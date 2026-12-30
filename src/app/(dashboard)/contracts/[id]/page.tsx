"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import Link from "next/link"
import { contractTypeLabel } from "@/lib/clm/contract-type-label"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ArrowLeft, Trash2, FileText, Calendar, DollarSign, Hash, Clock, AlertTriangle, CheckSquare, Plus, X, Sparkles, GitBranch, PenLine, Send, RefreshCw, Check, Users, ThumbsUp, ThumbsDown, FilePen, ShieldAlert, ListChecks, Flag, TrendingUp, ChevronDown, ChevronRight, FileX, Ban, Lock, Mail } from "lucide-react"
import { ColorStatCard } from "@/components/color-stat-card"
import { InfoHint } from "@/components/info-hint"
import { RecordDiscussion } from "@/components/discussions/record-discussion"
import { EsignSignatureSheet } from "@/components/contract-esign-signature-sheet"
import { ContractPaperSignatureButton, ContractPaperSignatureRow, type PaperSignatureInfo } from "@/components/contracts/contract-paper-signature"
import { deleteRefusal, signedTextRefusal } from "@/lib/clm/contract-safety-rules"
import { getContractSignatureEligibilityError } from "@/lib/clm/signature-eligibility"
import {
  amendRefusalKey,
  amountWithCurrency,
  approvalRefusalKey,
  deleteRefusalKey,
  esignRefusalKey,
  loadProblemOf,
  type ContractLoadProblemKind,
} from "@/lib/clm/screen-refusals"
import { ContractLoadProblem } from "@/components/contracts/contract-load-problem"
import { ApproverRoleSelect } from "@/components/contracts/approver-role-select"
import { formatDate as formatDateIn } from "@/lib/format-date"
import { ContractRenewDialog, ContractRenewalBanner, canRenew, type RenewalContract } from "@/components/contracts/contract-renewal"
import { ContractCancelDialog, ContractClosingBanner, ContractReopenButton, ContractTerminateDialog, canCancel, canTerminate, type ContractClosingInfo } from "@/components/contracts/contract-closing"
import { ContractDocumentsChain, type ChainSummary } from "@/components/contracts/contract-documents-chain"
import { ContractDocumentPack, type PackMade } from "@/components/contracts/contract-document-pack"
import { ContractTextSheet } from "@/components/contracts/contract-text-sheet"
import { ContractDeadlines, type DeadlinesSummary } from "@/components/contracts/contract-deadlines"
import { ContractFiles, ContractHistory } from "@/components/contracts/contract-files-history"
import { ContractLetterDialog, type LetterSeed } from "@/components/contracts/contract-letter-dialog"
import { ContractNextStep, ContractSimpleSection, ContractSimpleTabs, ContractSimpleTiles, ContractStageTrack, openSimpleSection, type SimpleTabBadge } from "@/components/contracts/contract-simple-view"
import { approveOwnDraft, cardAmount, cardDay, nextStepOf, signingSummaryOf, simpleStageOf, type NextAction } from "@/lib/clm/simple-card"
import { useContractsSimpleView } from "@/lib/clm/use-contracts-simple-view"
import type { ContractMoney } from "@/lib/clm/contract-money"
import { moneyText } from "@/lib/clm/contract-documents"
import { checkPermission, type Role } from "@/lib/permissions"
import { contractEditHref } from "@/lib/clm/contract-edit-href"
import { jumpToProblem } from "@/components/contracts/field-problem"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { ActionTile, MoreActions, NextStepAction, RecordActionBar, type MoreItem } from "@/components/record-actions/record-actions"
import { RecordEditButton } from "@/components/record-actions/record-title"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  SignerDraftFields,
  SignerLine,
  SignersSentList,
  emptySignerDraft,
  signerContactErrorKey,
  signerDraftsProblem,
  type SignerDraft,
  type SignerView,
  type SigningLink,
} from "@/components/contracts/contract-signers"
import { formatSignerPhone } from "@/lib/esign/signer-contact"
import {
  ContractAutoRenewalBlock,
  ContractAutoRenewalDialogs,
  ContractAutoRenewedBanner,
  type AutoRenewDialog,
} from "@/components/contracts/contract-auto-renewal"
import { autoRenewView, termsOfAmount } from "@/lib/clm/contract-auto-renewal"
import { Select } from "@/components/ui/select"
import { computeLineDiff, type LineDiffChunk } from "@/lib/clm/line-diff"
import { findResidualVars } from "@/lib/clm/residual-vars"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { cn } from "@/lib/utils"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { useOrgModules } from "@/lib/client/use-org-modules"

const statusColors: Record<string, "default" | "secondary" | "destructive"> = {
  active: "default",
  expired: "destructive",
  draft: "secondary",
}

// ─── E-sign types ─────────────────────────────────────────────────────────────

/** A signer as every e-sign route returns one (src/lib/esign/signer-view.ts). */
type EsignSigner = SignerView

interface EsignEnvelope {
  id: string
  subject: string
  message: string | null
  status: string
  sentAt: string | null
  completedAt: string | null
  expiresAt: string | null
  createdAt: string
  /** The immutable text a completed envelope bound its signers to. */
  signedVersion?: { versionNo: number; contentHash: string } | null
  provider?: string
  /** At DocuSign (src/lib/esign/docusign): whether its signed file has come, and what the sender has to know. */
  external?: { fileReady: boolean; status: string | null; problem: string | null } | null
  signers: EsignSigner[]
}

/** The words for what went wrong with an envelope at DocuSign; null — nothing the sender can do about. */
function docuSignProblemKey(problem: string | null | undefined): string | null {
  if (problem === "address_bounced") return "docusignBounced"
  if (problem === "contract_not_signable") return "docusignNotTaken"
  if (problem === "signed_after_withdrawal") return "docusignSignedAfter"
  if (problem === "withdraw_failed") return "docusignNotWithdrawn"
  return null
}

/**
 * The contract PDF in the screen's language. `envelopeId` asks for the signed
 * copy: the text that envelope's signers signed plus the signature sheet,
 * with times in this browser's zone.
 */
function contractPdfUrl(contractId: string, locale: string, envelopeId?: string): string {
  const q = new URLSearchParams({ download: "1", lang: locale })
  if (envelopeId) {
    q.set("signed", "1")
    q.set("envelope", envelopeId)
    try {
      q.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone)
    } catch {
      // no zone known: the sheet prints UTC
    }
  }
  return `/api/v1/contracts/${encodeURIComponent(contractId)}/pdf?${q.toString()}`
}

// The approval chain's statuses and roles are stored as English words; these
// name them in the reader's language (they were printed as stored).
const APPROVAL_STATUS_KEYS: Record<string, string> = {
  pending: "approvalStatusPending",
  approved: "approvalStatusApproved",
  rejected: "approvalStatusRejected",
  skipped: "approvalStatusSkipped",
  superseded: "approvalStatusSuperseded",
}
const APPROVAL_ROLE_KEYS: Record<string, string> = {
  admin: "approvalRoleAdmin",
  manager: "approvalRoleManager",
  sales: "approvalRoleSales",
  support: "approvalRoleSupport",
  viewer: "approvalRoleViewer",
  superadmin: "approvalRoleSuperadmin",
}

// ─── Approval types (parallel levels — Slice 3e-2) ────────────────────────────

interface ApprovalApproverInput {
  assigneeRole: string
}

interface ApprovalLevelInput {
  label: string
  approvers: ApprovalApproverInput[]
  mode: "all" | "any" | "quorum"
  quorum: string  // numeric string; empty means not set
  slaHours: string
}

/** Metadata row returned by the list endpoint (no renderedBody). */
interface ContractVersionRow {
  id: string
  versionNo: number
  source: string
  isCanonicalSigned: boolean
  contentHash: string
  note: string | null
  createdBy: string | null
  createdAt: string
}

/** Full row returned by the ?ids= endpoint (includes renderedBody). */
interface ContractVersionWithBody extends ContractVersionRow {
  renderedBody: string | null
}

const defaultApprover = (): ApprovalApproverInput => ({ assigneeRole: "" })
const defaultLevel = (): ApprovalLevelInput => ({
  label: "",
  approvers: [defaultApprover()],
  mode: "all",
  quorum: "",
  slaHours: "",
})

export default function ContractDetailPage() {
  const t = useTranslations("contracts")
  const tc = useTranslations("common")
  const tDocs = useTranslations("contractDocuments")
  const ts = useTranslations("contracts.simple")
  const tPack = useTranslations("contractPack")
  const ti = useTranslations("contractInbox")
  const td = useTranslations("contractDeadlines")
  // «Сроки и обязательства»: what the section's line says while it is closed.
  const [deadlines, setDeadlines] = useState<DeadlinesSummary | null>(null)
  const tf = useTranslations("contractFiles")
  const th = useTranslations("contractTimeline")
  const [fileCount, setFileCount] = useState<number | null>(null)
  // the latest event in words, for the closed «История» line; undefined until read
  const [latestEvent, setLatestEvent] = useState<string | null | undefined>(undefined)
  // «Простой вид договоров» (src/lib/clm/simple-view.ts): the organization's switch.
  const { simple, ready: viewReady } = useContractsSimpleView()
  const [money, setMoney] = useState<ContractMoney | null>(null)
  /** The document chain has reported the money once: before that the debt tile must not say «no invoices yet». */
  const [moneyRead, setMoneyRead] = useState(false)
  /** The chain could not be read: the debt tile says so instead of «…» for ever (audit 2026-12-05). */
  const [moneyFailed, setMoneyFailed] = useState(false)
  const [nextBusy, setNextBusy] = useState<NextAction | null>(null)
  const locale = useLocale()

  // ── AI panel label helpers ────────────────────────────────────────────────
  const categoryLabel = (c: string) => {
    const key = c.toLowerCase().trim().replace(/[\s-]+/g, "_")
    const map: Record<string, string> = {
      general: t("aiCategoryGeneral"), payment: t("aiCategoryPayment"), liability: t("aiCategoryLiability"),
      termination: t("aiCategoryTermination"), confidentiality: t("aiCategoryConfidentiality"),
      intellectual_property: t("aiCategoryIp"), ip: t("aiCategoryIp"), warranty: t("aiCategoryWarranty"),
      indemnity: t("aiCategoryIndemnity"), indemnification: t("aiCategoryIndemnity"),
      service: t("aiCategoryService"), services: t("aiCategoryService"), sla: t("aiCategorySla"),
      service_level_agreement: t("aiCategorySla"), definitions: t("aiCategoryDefinitions"), definition: t("aiCategoryDefinitions"),
      governing_law: t("aiCategoryGoverningLaw"), scope: t("aiCategoryScope"), term: t("aiCategoryTerm"),
      renewal: t("aiCategoryRenewal"), data_protection: t("aiCategoryDataProtection"),
      dispute_resolution: t("aiCategoryDispute"), disputes: t("aiCategoryDispute"),
    }
    return map[key] ?? c.replace(/_/g, " ")
  }
  const partyLabel = (p: string) => {
    const roleMap: Record<string, string> = {
      provider: t("aiPartyProvider"), client: t("aiPartyClient"), supplier: t("aiPartySupplier"),
      customer: t("aiPartyCustomer"), vendor: t("aiPartyVendor"), both: t("aiPartyBoth"), either: t("aiPartyEither"),
    }
    const m = p.match(/^\s*([A-Za-z]+)(.*)$/) // leading role word, keep any "(company)" suffix
    if (m && roleMap[m[1].toLowerCase()]) return roleMap[m[1].toLowerCase()] + m[2]
    return p
  }
  const scoringRiskLabel = (r: string) => {
    const map: Record<string, string> = {
      low: t("aiInsightsRiskLow"), medium: t("aiInsightsRiskMedium"), high: t("aiInsightsRiskHigh"),
      unknown: t("aiInsightsRiskUnknown"), standard: t("aiRiskStandard"), fallback: t("aiRiskFallback"), high_risk: t("aiRiskHighRisk"),
    }
    return map[r.toLowerCase()] ?? r.replace(/_/g, " ")
  }
  // ─────────────────────────────────────────────────────────────────────────

  const params = useParams()
  const router = useRouter()
  const { data: session, status: sessionStatus } = useSession()
  const [contract, setContract] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  // Why the page has no contract to show: not found, not this person's to see, or not read (audit 2026-12-05).
  const [loadProblem, setLoadProblem] = useState<ContractLoadProblemKind | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  // «Расторгнуть договор» / «Отменить договор» (src/components/contracts/contract-closing.tsx)
  const [terminateOpen, setTerminateOpen] = useState(false)
  // «Расторгнуть с этой даты» from a letter the other side agreed to: the window opens with its day and reason.
  const [terminatePreset, setTerminatePreset] = useState<{ date: string; reason: string; note: string } | null>(null)
  // «Продлить» (src/components/contracts/contract-renewal.tsx); the renewal e-mail links here with ?renew=1.
  const [renewOpen, setRenewOpen] = useState(false)
  const searchParams = useSearchParams()
  const renewAsked = searchParams?.get("renew") === "1"
  const [renewDismissed, setRenewDismissed] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  // «Письмо клиенту» (src/components/contracts/contract-letter-dialog.tsx): open while there is a seed; after a
  // letter the files and the history are read again. The deadlines page links here with ?letter=claim&milestone=.
  const [letterSeed, setLetterSeed] = useState<LetterSeed | null>(null)
  const [lettersSent, setLettersSent] = useState(0)
  const orgId = session?.user?.organizationId

  // ── Create Invoice state (Slice 7c) ─────────────────────────────────────
  const [createInvoiceLoading, setCreateInvoiceLoading] = useState(false)
  const [createdInvoiceId, setCreatedInvoiceId] = useState<string | null>(null)
  // Bumped when the card makes an invoice itself: the document chain reads the money again (see handleCreateInvoice).
  const [docsReload, setDocsReload] = useState(0)
  // «Создать документы» (src/lib/clm/document-pack.ts): what the chain has, the pack panel, and what it just made
  const [chainSummary, setChainSummary] = useState<ChainSummary | null>(null)
  const [packOpen, setPackOpen] = useState(false)
  const [packMade, setPackMade] = useState<string[]>([])

  // Submit-for-approval dialog state (parallel levels — Slice 3e-2)
  const [approvalOpen, setApprovalOpen] = useState(false)
  const [approvalLevels, setApprovalLevels] = useState<ApprovalLevelInput[]>([defaultLevel()])
  const [approvalLoading, setApprovalLoading] = useState(false)
  const [approvalError, setApprovalError] = useState<string | null>(null)

  // Approve/reject action state
  const [approvalActionLoading, setApprovalActionLoading] = useState<string | null>(null) // stageId being acted on

  // Version history state
  const [versions, setVersions] = useState<ContractVersionRow[]>([])
  const [versionsLoading, setVersionsLoading] = useState(false)
  // «No version yet» is said only once the list has been read: until then the section says nothing.
  const [versionsRead, setVersionsRead] = useState(false)
  const [diffFrom, setDiffFrom] = useState<string>("")
  const [diffTo, setDiffTo] = useState<string>("")
  const [diffOpen, setDiffOpen] = useState(false)
  const [diffChunks, setDiffChunks] = useState<LineDiffChunk[]>([])
  const [diffTooLarge, setDiffTooLarge] = useState(false)

  // ── AI Redline state (Slice 6d) ───────────────────────────────────────────
  interface AiRedlineDelta {
    changeType: "added" | "removed" | "modified"
    clauseTitle: string
    summary: string
    severity: "low" | "medium" | "high"
  }
  interface AiRedline {
    id: string
    status: string
    model: string
    deltas: AiRedlineDelta[]
    overallAssessment: string
    fromVersionId: string
    toVersionId: string
    promptTokens: number | null
    completionTokens: number | null
    costUsd: string | null
    createdAt: string
  }
  const [aiRedline, setAiRedline] = useState<AiRedline | null>(null)
  const [aiRedlining, setAiRedlining] = useState(false)
  const [aiRedlineError, setAiRedlineError] = useState<string | null>(null)
  // Version selectors for redline (default to the two latest when versions load)
  const [redlineFrom, setRedlineFrom] = useState<string>("")
  const [redlineTo, setRedlineTo]     = useState<string>("")

  // E-signature state
  const [envelopes, setEnvelopes] = useState<EsignEnvelope[]>([])
  const [envelopesLoading, setEnvelopesLoading] = useState(false)
  /** The envelopes have been read once: before that the signing tile must not say «not sent» about a signed contract. */
  const [envelopesRead, setEnvelopesRead] = useState(false)
  const [esignDialogOpen, setEsignDialogOpen] = useState(false)
  const [esignMessage, setEsignMessage] = useState("")
  const [esignMessageOpen, setEsignMessageOpen] = useState(false)
  const [esignSigners, setEsignSigners] = useState<SignerDraft[]>([emptySignerDraft()])
  /** What «send» answered: who was sent what, shown instead of a window of links. */
  const [esignSent, setEsignSent] = useState<{ signers: SignerView[]; expiresAt: string | null }>({ signers: [], expiresAt: null })
  const [esignLoading, setEsignLoading] = useState(false)
  const [esignError, setEsignError] = useState<string | null>(null)
  /** The organization's DocuSign is connected: the window asks which way to send. */
  const [docuSignOn, setDocuSignOn] = useState(false)
  const [esignVia, setEsignVia] = useState<"native" | "docusign">("native")
  // Signing links are only returned at send time; stored per-send session only
  const [esignLinks, setEsignLinks] = useState<SigningLink[]>([])
  const [esignLinksDialogOpen, setEsignLinksDialogOpen] = useState(false)
  // Auto-renewal: which of its two windows is open, and a request in flight.
  const [autoRenewDialog, setAutoRenewDialog] = useState<AutoRenewDialog>(null)
  const [autoRenewBusy, setAutoRenewBusy] = useState(false)
  // Per-link copy-confirmation state (signerId → boolean)

  // "View Document" dialog state
  const [docOpen, setDocOpen] = useState(false)

  // Amendment dialog state (Slice 4a)
  const [amendOpen, setAmendOpen] = useState(false)
  const [amendBody, setAmendBody] = useState("")
  const [amendNote, setAmendNote] = useState("")
  const [amendTitle, setAmendTitle] = useState("")
  const [amendLoading, setAmendLoading] = useState(false)
  const [amendError, setAmendError] = useState<string | null>(null)

  // Deviation flags state (Slice 4c)
  interface DeviationFlag {
    id: string
    clauseId: string | null
    clauseTitle: string
    deviationType: string
    severity: string
    status: string
    waivedBy: string | null
    waivedAt: string | null
    waivedReason: string | null
    detectedAt: string
  }
  const [deviations, setDeviations] = useState<DeviationFlag[]>([])
  const [deviationsLoading, setDeviationsLoading] = useState(false)
  const [deviationsRescanning, setDeviationsRescanning] = useState(false)
  const [waiveOpen, setWaiveOpen] = useState(false)
  const [waiveFlagId, setWaiveFlagId] = useState<string | null>(null)
  const [waiveReason, setWaiveReason] = useState("")
  const [waiveLoading, setWaiveLoading] = useState(false)

  // ── Revenue Recognition state (Slice 5b-2) ────────────────────────────────
  const [pos, setPos] = useState<any[]>([])
  const [posLoading, setPosLoading] = useState(false)
  const [posRecalcLoading, setPosRecalcLoading] = useState(false)
  const [posError, setPosError] = useState<string | null>(null)
  const [expandedPoId, setExpandedPoId] = useState<string | null>(null)
  const [poSchedules, setPoSchedules] = useState<Record<string, any>>({})
  const [poSchedulesLoading, setPoSchedulesLoading] = useState<Record<string, boolean>>({})
  // Add obligation dialog
  const [rrDialogOpen, setRrDialogOpen] = useState(false)
  const [rrDesc, setRrDesc] = useState("")
  const [rrSsp, setRrSsp] = useState("")
  const [rrMethod, setRrMethod] = useState<"point_in_time" | "over_time_straight_line" | "milestone" | "usage_based">("point_in_time")
  const [rrPeriodStart, setRrPeriodStart] = useState("")
  const [rrPeriodEnd, setRrPeriodEnd] = useState("")
  const [rrMilestones, setRrMilestones] = useState<{label: string; weight: string; dueAt: string}[]>([{label:"",weight:"1",dueAt:""}])
  const [rrSaving, setRrSaving] = useState(false)
  const [rrDialogError, setRrDialogError] = useState<string | null>(null)

  // ── AI Insights state (Slice 6a) ──────────────────────────────────────────
  interface AiClause {
    title: string
    text: string
    category: string
    inferredRiskLevel: string
  }
  interface AiObligation {
    label: string
    party: string
    dueDateText: string
    condition: string
  }
  interface AiExtraction {
    id: string
    status: string
    model: string
    extractedClauses: AiClause[]
    extractedObligations: AiObligation[]
    contractVersionId: string | null
    promptTokens: number | null
    completionTokens: number | null
    costUsd: string | null
    createdAt: string
  }
  const [aiExtraction, setAiExtraction] = useState<AiExtraction | null>(null)
  const [aiExtracting, setAiExtracting] = useState(false)
  const [aiExtractionError, setAiExtractionError] = useState<string | null>(null)

  // ── AI Risk Score state (Slice 6b) ────────────────────────────────────────
  interface AiClauseScore {
    clauseTitle: string
    matchedLibraryClauseId: string | null
    riskLevel: string
    deviationType: string | null
    severity: string | null
    rationale: string
    suggestedFallbackClauseId: string | null
  }
  interface AiRiskScore {
    id: string
    status: string
    model: string
    overallRisk: string
    clauseScores: AiClauseScore[]
    extractionId: string | null
    deviationFlagsCreated?: number
    promptTokens: number | null
    completionTokens: number | null
    costUsd: string | null
    createdAt: string
  }
  const [aiRiskScore, setAiRiskScore] = useState<AiRiskScore | null>(null)
  const [aiScoring, setAiScoring] = useState(false)
  const [aiScoringError, setAiScoringError] = useState<string | null>(null)

  // ── Reindex state (Slice 6c) ──────────────────────────────────────────────
  const [aiReindexing, setAiReindexing] = useState(false)

  const handleAiReindex = async () => {
    if (!params.id || !orgId) return
    setAiReindexing(true)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/reindex`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
      })
      const json = await res.json()
      if (json.success) {
        toast.success(t("reindexSuccess"))
      } else {
        toast.error(json.errorKey ? t(json.errorKey) : (json.error ?? t("reindexError")))
      }
    } catch (err) {
      console.error(err)
      toast.error(t("reindexError"))
    } finally {
      setAiReindexing(false)
    }
  }

  const fetchAiRiskScore = async () => {
    if (!params.id || !orgId) return
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/score-risk`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success && json.data) setAiRiskScore(json.data)
    } catch (err) {
      console.error(err)
    }
  }

  useEffect(() => {
    if (params.id && orgId) fetchAiRiskScore()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id, orgId])

  const handleAiScoreRisk = async () => {
    if (!params.id || !orgId) return
    setAiScoring(true)
    setAiScoringError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/score-risk`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
      })
      const json = await res.json()
      if (json.success && json.data) {
        setAiRiskScore(json.data)
        // Refresh deviation flags panel since new flags may have been auto-created
        fetchDeviations()
      } else {
        setAiScoringError(json.errorKey ? t(json.errorKey) : (json.error ?? t("aiRiskScoreError")))
      }
    } catch (err) {
      console.error(err)
      setAiScoringError(t("aiRiskScoreError"))
    } finally {
      setAiScoring(false)
    }
  }

  // ── AI Redline handlers (Slice 6d) ────────────────────────────────────────
  const fetchAiRedline = async (fromId?: string, toId?: string) => {
    if (!params.id || !orgId) return
    try {
      // When a specific pair is requested, scope the GET to that pair so the
      // displayed redline always matches the selected from/to selectors.
      const from = fromId ?? redlineFrom
      const to   = toId   ?? redlineTo
      const qs   = from && to ? `?fromVersionId=${encodeURIComponent(from)}&toVersionId=${encodeURIComponent(to)}` : ""
      const res = await fetch(`/api/v1/contracts/${params.id}/redline${qs}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success && json.data) setAiRedline(json.data)
    } catch (err) {
      console.error(err)
    }
  }

  useEffect(() => {
    if (params.id && orgId) fetchAiRedline()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id, orgId])

  // Re-fetch the stored redline whenever the user changes the from/to pair so
  // the displayed result always matches the selected pair (not a later pair's result).
  useEffect(() => {
    if (params.id && orgId && redlineFrom && redlineTo) {
      fetchAiRedline(redlineFrom, redlineTo)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [redlineFrom, redlineTo])

  const handleAiRedline = async () => {
    if (!params.id || !orgId || !redlineFrom || !redlineTo) return
    setAiRedlining(true)
    setAiRedlineError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/redline`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
        body: JSON.stringify({ fromVersionId: redlineFrom, toVersionId: redlineTo }),
      })
      const json = await res.json()
      if (json.success && json.data) {
        setAiRedline(json.data)
      } else {
        setAiRedlineError(json.errorKey ? t(json.errorKey) : (json.error ?? t("aiRedlineError")))
      }
    } catch (err) {
      console.error(err)
      setAiRedlineError(t("aiRedlineError"))
    } finally {
      setAiRedlining(false)
    }
  }

  const fetchAiExtraction = async () => {
    if (!params.id || !orgId) return
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/extract`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success && json.data) setAiExtraction(json.data)
    } catch (err) {
      console.error(err)
    }
  }

  useEffect(() => {
    if (params.id && orgId) fetchAiExtraction()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id, orgId])

  const handleAiExtract = async () => {
    if (!params.id || !orgId) return
    setAiExtracting(true)
    setAiExtractionError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/extract`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
      })
      const json = await res.json()
      if (json.success && json.data) {
        setAiExtraction(json.data)
      } else {
        setAiExtractionError(json.errorKey ? t(json.errorKey) : (json.error ?? t("aiInsightsError")))
      }
    } catch (err) {
      console.error(err)
      setAiExtractionError(t("aiInsightsError"))
    } finally {
      setAiExtracting(false)
    }
  }

  const fetchContract = async () => {
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success && json.data) {
        setContract(json.data)
        setLoadProblem(null)
      } else {
        // A card already on screen stays as it is; a page with nothing to show says why.
        setLoadProblem(loadProblemOf(res.status))
      }
    } catch {
      setLoadProblem(loadProblemOf(null))
    } finally {
      setLoading(false)
    }
  }

  const fetchVersions = async () => {
    if (!params.id) return
    setVersionsLoading(true)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/versions`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (Array.isArray(json.versions)) {
        setVersions(json.versions)
        setVersionsRead(true)
        // Auto-default AI Redline selectors to the two latest versions
        if (json.versions.length >= 2) {
          const sorted = [...json.versions].sort(
            (a: ContractVersionRow, b: ContractVersionRow) => b.versionNo - a.versionNo,
          )
          setRedlineTo(sorted[0].id)
          setRedlineFrom(sorted[1].id)
        }
      }
    } catch (err) {
      console.error(err)
    } finally {
      setVersionsLoading(false)
    }
  }

  const fetchEnvelopes = async () => {
    if (!params.id) return
    setEnvelopesLoading(true)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/esign`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success && Array.isArray(json.data)) setEnvelopes(json.data)
      if (json.success) setDocuSignOn(Boolean(json.providers?.docusign))
    } catch (err) {
      console.error(err)
    } finally {
      setEnvelopesLoading(false)
      setEnvelopesRead(true)
    }
  }

  useEffect(() => {
    if (params.id) fetchContract()
  }, [params.id, session?.user?.id, session?.user?.organizationId])

  // «Təsdiqə göndər» in the contract wizard lands here with ?approve=1: the
  // approval chain is chosen in this page's dialog, so it opens by itself once,
  // for a draft without unresolved {{fields}}, and the address forgets it.
  useEffect(() => {
    if (!contract || !viewReady || typeof window === "undefined") return
    const url = new URL(window.location.href)
    if (url.searchParams.get("approve") !== "1") return
    url.searchParams.delete("approve")
    window.history.replaceState(null, "", url.pathname + (url.search ? url.search : "") + url.hash)
    // In the simple view the card itself says what to do now: no window of stages opens.
    if (!simple && contract.status === "draft" && findResidualVars(contract.renderedBody).length === 0) {
      setApprovalOpen(true)
      setApprovalError(null)
    }
  }, [contract, viewReady, simple])

  // The pencil of a signed contract lands here with ?amend=1 (contract-edit-href.ts): its terms change by a
  // supplementary agreement, so the documents open and «Əlavə saziş hazırla» is brought into view, once.
  useEffect(() => {
    if (!contract || !viewReady || typeof window === "undefined") return
    const url = new URL(window.location.href)
    if (url.searchParams.get("amend") !== "1") return
    url.searchParams.delete("amend")
    window.history.replaceState(null, "", url.pathname + (url.search ? url.search : "") + url.hash)
    openSimpleSection("simple-docs")
    const section = document.getElementById("simple-docs")
    let tries = 0
    const look = () => {
      if (jumpToProblem("chain-make-amendment")) return
      if (++tries < 20) window.setTimeout(look, 250)
      else (section ?? document.querySelector<HTMLElement>('[data-testid="chain-amendments"]'))?.scrollIntoView?.({ block: "start" })
    }
    look()
  }, [contract, viewReady])

  // The deadlines page's «Напомнить» lands here with ?letter=claim&milestone=<id> (or &invoiceNo=&invoiceDue= for an
  // unpaid invoice): the letter dialog opens once, with that deadline in the claim, and the address forgets it.
  useEffect(() => {
    if (!contract || typeof window === "undefined") return
    const url = new URL(window.location.href)
    const asked = url.searchParams.get("letter")
    if (asked !== "claim" && asked !== "non_renewal") return
    const milestone = url.searchParams.get("milestone")
    // A row «из договора» about an unpaid invoice links with its number and due day: the claim opens about it.
    const invoiceNo = (url.searchParams.get("invoiceNo") ?? "").slice(0, 60)
    const invoiceDue = url.searchParams.get("invoiceDue") ?? ""
    for (const key of ["letter", "milestone", "invoiceNo", "invoiceDue"]) url.searchParams.delete(key)
    window.history.replaceState(null, "", url.pathname + (url.search ? url.search : "") + url.hash)
    if (asked === "claim" && invoiceNo && /^\d{4}-\d{2}-\d{2}/.test(invoiceDue) && Number.isFinite(new Date(invoiceDue).getTime())) {
      return setLetterSeed({ kind: "claim", invoice: { number: invoiceNo, dueAt: invoiceDue } })
    }
    if (asked !== "claim" || !milestone) return setLetterSeed({ kind: asked })
    fetch(`/api/v1/contracts/${encodeURIComponent(contract.id)}/milestones`)
      .then((res) => res.json())
      .then((json) => {
        const row = Array.isArray(json?.data) ? json.data.find((r: { id: string }) => r.id === milestone) : null
        setLetterSeed({ kind: "claim", deadline: row?.dueAt ? { label: row.label, dueAt: row.dueAt } : null })
      })
      .catch(() => setLetterSeed({ kind: "claim" }))
  }, [contract?.id])

  useEffect(() => {
    if (params.id && orgId) fetchVersions()
  }, [params.id, orgId])

  useEffect(() => {
    if (params.id && orgId) fetchEnvelopes()
  }, [params.id, orgId])

  const fetchDeviations = async () => {
    if (!params.id) return
    setDeviationsLoading(true)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/deviations`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success && Array.isArray(json.data)) setDeviations(json.data)
    } catch (err) {
      console.error(err)
    } finally {
      setDeviationsLoading(false)
    }
  }

  useEffect(() => {
    if (params.id && orgId) fetchDeviations()
  }, [params.id, orgId])

  // ─── Revenue Recognition helpers (Slice 5b-2) ───────────────────────────────

  const userRole = session?.user?.role as string | undefined
  const isFinanceUser = userRole === "admin" || userRole === "superadmin" || userRole === "manager"
  // Invoices are the Finance module's, the company card the CRM's (audit 2026-12-03, «договоры без других модулей»):
  // an organization with Contracts alone is not offered «Выставить счёт», money it never invoices, or a dead link.
  const orgModules = useOrgModules()
  // By a contract of buying we pay: nothing is invoiced by it (src/lib/clm/contract-requests.ts).
  const buying = contract?.side === "buy"
  const canInvoice = isFinanceUser && orgModules.has("finance") && !buying
  const companyCardOpens = orgModules.has("crm") // the CRM's company and contact cards; else «Контрагенты»

  const fetchPos = async () => {
    if (!params.id) return
    setPosLoading(true)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/performance-obligations`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success && Array.isArray(json.data)) setPos(json.data)
    } catch (err) {
      console.error(err)
    } finally {
      setPosLoading(false)
    }
  }

  useEffect(() => {
    if (params.id && orgId && isFinanceUser) fetchPos()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id, orgId, isFinanceUser])

  const fetchPoSchedules = async (poId: string) => {
    setPoSchedulesLoading((s) => ({ ...s, [poId]: true }))
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/performance-obligations/${poId}/schedules`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success) {
        setPoSchedules((s) => ({ ...s, [poId]: json.data }))
      }
    } catch (err) {
      console.error(err)
    } finally {
      setPoSchedulesLoading((s) => ({ ...s, [poId]: false }))
    }
  }

  const handlePoExpand = (poId: string) => {
    if (expandedPoId === poId) {
      setExpandedPoId(null)
    } else {
      setExpandedPoId(poId)
      if (!poSchedules[poId]) {
        fetchPoSchedules(poId)
      }
    }
  }

  const handleRrRecalculate = async () => {
    if (!params.id) return
    setPosRecalcLoading(true)
    setPosError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/performance-obligations/recalculate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
      })
      const json = await res.json()
      if (!json.success) {
        setPosError(json.error || t("rrRecalcError"))
        toast.error(json.error || t("rrRecalcError"))
        return
      }
      toast.success(t("rrRecalcSuccess"))
      await fetchPos()
      // Reload schedules for any expanded PO.
      if (expandedPoId) fetchPoSchedules(expandedPoId)
    } catch {
      toast.error(t("rrRecalcError"))
    } finally {
      setPosRecalcLoading(false)
    }
  }

  const openRrDialog = () => {
    setRrDesc("")
    setRrSsp("")
    setRrMethod("point_in_time")
    setRrPeriodStart("")
    setRrPeriodEnd("")
    setRrMilestones([{label:"",weight:"1",dueAt:""}])
    setRrDialogError(null)
    setRrDialogOpen(true)
  }

  const handleRrSave = async () => {
    if (!rrDesc.trim()) { setRrDialogError(t("rrDescRequired")); return }
    if (!rrPeriodStart || !rrPeriodEnd) { setRrDialogError(t("rrPeriodEndError")); return }
    if (new Date(rrPeriodEnd) < new Date(rrPeriodStart)) { setRrDialogError(t("rrPeriodEndError")); return }
    if (rrMethod === "milestone") {
      if (rrMilestones.length === 0) { setRrDialogError(t("rrMilestoneRequired")); return }
      for (const m of rrMilestones) {
        if (!m.label.trim()) { setRrDialogError(t("rrMilestoneLabelRequired")); return }
        if (!m.weight || isNaN(Number(m.weight)) || Number(m.weight) <= 0) { setRrDialogError(t("rrMilestoneWeightRequired")); return }
        if (!m.dueAt) { setRrDialogError(t("rrMilestoneDueRequired")); return }
      }
    }
    setRrSaving(true)
    setRrDialogError(null)
    try {
      const body: Record<string, unknown> = {
        description:      rrDesc.trim(),
        recognitionMethod: rrMethod,
        periodStart:      rrPeriodStart,
        periodEnd:        rrPeriodEnd,
      }
      if (rrSsp.trim()) body.standaloneSellingPrice = rrSsp.trim()
      if (rrMethod === "milestone") {
        body.milestones = rrMilestones.map((m) => ({
          label:  m.label.trim(),
          weight: Math.round(Number(m.weight)),
          dueAt:  m.dueAt,
        }))
      }
      const res = await fetch(`/api/v1/contracts/${params.id}/performance-obligations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!json.success) { setRrDialogError(json.error || t("rrSaveError")); return }
      toast.success(t("rrSaveSuccess"))
      setRrDialogOpen(false)
      await fetchPos()
    } catch {
      setRrDialogError(t("rrSaveError"))
    } finally {
      setRrSaving(false)
    }
  }


  const handleDeviationAction = async (flagId: string, action: "acknowledge" | "waive", reason?: string) => {
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/deviations/${flagId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
        body: JSON.stringify({ action, reason }),
      })
      const json = await res.json()
      if (!json.success) { toast.error(t("deviationsActionFailed")); return }
      await fetchDeviations()
    } catch {
      toast.error(t("deviationsActionFailed"))
    }
  }

  const handleRescan = async () => {
    if (!params.id) return
    setDeviationsRescanning(true)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/deviations/rescan`, {
        method: "POST",
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (!json.success) { toast.error(t("deviationsRescanFailed")); return }
      toast.success(t("deviationsRescanSuccess"))
      await fetchDeviations()
    } catch {
      toast.error(t("deviationsRescanFailed"))
    } finally {
      setDeviationsRescanning(false)
    }
  }

  const openWaiveDialog = (flagId: string) => {
    setWaiveFlagId(flagId)
    setWaiveReason("")
    setWaiveOpen(true)
  }

  const handleWaiveConfirm = async () => {
    if (!waiveFlagId) return
    setWaiveLoading(true)
    await handleDeviationAction(waiveFlagId, "waive", waiveReason || undefined)
    setWaiveLoading(false)
    setWaiveOpen(false)
    setWaiveFlagId(null)
    setWaiveReason("")
  }

  const handleDelete = async () => {
    const res = await fetch(`/api/v1/contracts/${params.id}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) {
      const reason = deleteRefusalKey(json?.code)
      throw new Error(reason ? t(reason as never) : tc("errorDeleteFailed"))
    }
    router.push("/contracts")
  }

  // ── Level-level helpers ────────────────────────────────────────────────────
  const addLevel = () => {
    if (approvalLevels.length < 5) setApprovalLevels((s) => [...s, defaultLevel()])
  }
  const removeLevel = (idx: number) => {
    setApprovalLevels((s) => s.filter((_, i) => i !== idx))
  }
  const updateLevel = <K extends keyof ApprovalLevelInput>(
    idx: number,
    field: K,
    value: ApprovalLevelInput[K],
  ) => {
    setApprovalLevels((s) => s.map((lvl, i) => i === idx ? { ...lvl, [field]: value } : lvl))
  }

  // ── Approver-level helpers (within a level) ────────────────────────────────
  const addApprover = (lvlIdx: number) => {
    setApprovalLevels((s) => s.map((lvl, i) =>
      i === lvlIdx && lvl.approvers.length < 8
        ? { ...lvl, approvers: [...lvl.approvers, defaultApprover()] }
        : lvl,
    ))
  }
  const removeApprover = (lvlIdx: number, apprIdx: number) => {
    setApprovalLevels((s) => s.map((lvl, i) =>
      i === lvlIdx
        ? { ...lvl, approvers: lvl.approvers.filter((_, j) => j !== apprIdx) }
        : lvl,
    ))
  }
  const updateApprover = (lvlIdx: number, apprIdx: number, value: string) => {
    setApprovalLevels((s) => s.map((lvl, i) =>
      i === lvlIdx
        ? {
            ...lvl,
            approvers: lvl.approvers.map((a, j) =>
              j === apprIdx ? { assigneeRole: value } : a,
            ),
          }
        : lvl,
    ))
  }

  const handleSubmitForApproval = async () => {
    // Validate: all levels must have a label
    const invalidLabel = approvalLevels.some((l) => !l.label.trim())
    if (invalidLabel) {
      setApprovalError(t("approvalStageLabelRequired"))
      return
    }
    // Validate: quorum levels must have a valid quorum value
    for (let i = 0; i < approvalLevels.length; i++) {
      const lvl = approvalLevels[i]
      if (lvl.mode === "quorum") {
        const q = parseInt(lvl.quorum, 10)
        if (!lvl.quorum.trim() || isNaN(q) || q < 1 || q > lvl.approvers.length) {
          setApprovalError(t("approvalQuorumInvalid", { num: i + 1, max: lvl.approvers.length }))
          return
        }
      }
    }
    setApprovalLoading(true)
    setApprovalError(null)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/submit-for-approval`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stages: approvalLevels.map((lvl) => ({
            label: lvl.label.trim(),
            approvers: lvl.approvers.map((a) => ({
              ...(a.assigneeRole.trim() ? { assigneeRole: a.assigneeRole.trim() } : {}),
            })),
            mode: lvl.mode,
            ...(lvl.mode === "quorum" && lvl.quorum.trim()
              ? { quorum: parseInt(lvl.quorum.trim(), 10) }
              : {}),
            ...(lvl.slaHours.trim() ? { slaHours: parseInt(lvl.slaHours.trim(), 10) } : {}),
          })),
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        // the refusal in our words, never the server's English (audit 2026-12-05)
        setApprovalError(t(approvalRefusalKey(json?.code) as never))
        return
      }
      setApprovalOpen(false)
      setApprovalLevels([defaultLevel()])
      await fetchContract()
    } catch {
      setApprovalError(t("approvalSubmitError"))
    } finally {
      setApprovalLoading(false)
    }
  }

  // ── Approve / Reject a stage in a parallel level ───────────────────────────
  const handleDecideStage = async (stageId: string, stageOrder: number, decision: "approve" | "reject") => {
    setApprovalActionLoading(stageId)
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (orgId) headers["x-organization-id"] = String(orgId)
      const res = await fetch(`/api/v1/contracts/${params.id}/approvals/${stageOrder}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ decision, stageId }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        // Surface the error non-destructively, in words: «you sent it yourself» is not «try again»
        setApprovalError(t(approvalRefusalKey(json?.code, "approvalDecideError") as never))
        return
      }
      setApprovalError(null)
      await fetchContract()
    } catch {
      setApprovalError(t("approvalDecideError"))
    } finally {
      setApprovalActionLoading(null)
    }
  }

  /** Max body size / line-count we're willing to pass to the O(m*n) LCS diff. */
  const DIFF_MAX_CHARS = 200_000
  const DIFF_MAX_LINES = 4_000

  const handleCompare = async () => {
    if (!diffFrom || !diffTo || diffFrom === diffTo) return

    // Fetch the two version bodies from the server via ?ids= (the list endpoint
    // intentionally omits renderedBody; this targeted fetch returns it).
    const res = await fetch(
      `/api/v1/contracts/${params.id}/versions?ids=${encodeURIComponent(`${diffFrom},${diffTo}`)}`,
      { headers: orgId ? { "x-organization-id": String(orgId) } : ({} as Record<string, string>) },
    )
    const json = res.ok ? await res.json().catch(() => null) : null
    const fetched: ContractVersionWithBody[] = json?.versions ?? []

    const fromVersion = fetched.find((v) => v.id === diffFrom)
    const toVersion = fetched.find((v) => v.id === diffTo)
    // a comparison that could not be made says so: the button did nothing at all (audit 2026-12-05)
    if (!fromVersion || !toVersion) return void toast.error(t("versionsCompareFailed"))

    const aBody = fromVersion.renderedBody ?? ""
    const bBody = toVersion.renderedBody ?? ""

    // Size guard: O(m*n) LCS is too slow / memory-hungry for very large bodies.
    // Show a "too large" message instead of locking up the browser.
    const tooLarge =
      aBody.length > DIFF_MAX_CHARS ||
      bBody.length > DIFF_MAX_CHARS ||
      aBody.split("\n").length > DIFF_MAX_LINES ||
      bBody.split("\n").length > DIFF_MAX_LINES

    setDiffTooLarge(tooLarge)
    setDiffChunks(tooLarge ? [] : computeLineDiff(aBody, bBody))
    setDiffOpen(true)
  }

  // ── E-sign signer input helpers ────────────────────────────────────────────

  // The counterparty's contact is who usually signs: the window opens with
  // their name, number and address from the contact card, ready to correct.
  const openEsignDialog = () => {
    const contact = contract?.contact as { fullName?: string | null; phone?: string | null; email?: string | null } | null | undefined
    const prefilled: SignerDraft | null =
      contact?.fullName && (contact.phone || contact.email)
        ? { fullName: contact.fullName, phone: formatSignerPhone(contact.phone) || contact.phone || "", email: contact.email ?? "", role: "signer", fromContact: true }
        : null
    setEsignMessage("")
    setEsignMessageOpen(false)
    setEsignSigners([prefilled ?? emptySignerDraft()])
    setEsignError(null)
    setEsignDialogOpen(true)
  }

  const handleSendForSignature = async () => {
    const viaDocuSign = docuSignOn && esignVia === "docusign"
    const problem = signerDraftsProblem(esignSigners, viaDocuSign)
    if (problem) {
      setEsignError(t(problem === "name" ? "esignSignerNameRequired" : problem === "bad_email" ? "esignSignerBadEmail" : problem === "no_email" ? "esignErrDocuSignEmail" : "esignSignerContactRequired"))
      return
    }
    setEsignLoading(true)
    setEsignError(null)
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (orgId) headers["x-organization-id"] = String(orgId)

      // Step 1: create envelope. No subject: the signer reads the contract's
      // own title and number, which the server puts there.
      const createRes = await fetch(`/api/v1/contracts/${params.id}/esign`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: esignMessage.trim() || undefined,
          signers: esignSigners.map((s, idx) => ({
            fullName: s.fullName.trim(),
            phone: s.phone.trim() || null,
            email: s.email.trim() || null,
            role: s.role,
            order: idx + 1,
          })),
        }),
      })
      const createJson = await createRes.json().catch(() => null)
      if (!createRes.ok || !createJson?.success) {
        setEsignError(createJson?.code === "SIGNER_CONTACT" ? t(signerContactErrorKey(createJson.problem)) : t(esignRefusalKey(createJson?.code, "esignCreateError") as never))
        return
      }
      const envelopeId = createJson.data.envelope.id

      // Step 2: send envelope
      const sendRes = await fetch(`/api/v1/contracts/${params.id}/esign/${envelopeId}/send`, {
        method: "POST",
        headers,
        ...(viaDocuSign ? { body: JSON.stringify({ provider: "docusign" }) } : {}),
      })
      const sendJson = await sendRes.json().catch(() => null)
      if (!sendRes.ok || !sendJson?.success) {
        setEsignError(sendJson?.errorKey === "esignNotConfigured" ? t("esignNotConfigured") : t(esignRefusalKey(sendJson?.code, "esignSendError") as never))
        return
      }

      // Success: the links are returned only now, with what was sent to whom.
      const links: SigningLink[] = sendJson.data.signingLinks ?? []
      setEsignLinks(links)
      setEsignSent({ signers: (sendJson.data.signers ?? []) as SignerView[], expiresAt: sendJson.data.envelope?.expiresAt ?? null })
      setEsignDialogOpen(false)
      await fetchEnvelopes()
      toast.success(t("esignSentSuccess"))
      if (links.length > 0) {
        setEsignLinksDialogOpen(true)
      }
    } catch {
      setEsignError(t("esignSendError"))
    } finally {
      setEsignLoading(false)
    }
  }

  // ── Amendment handler (Slice 4a) ───────────────────────────────────────────

  const openAmendDialog = () => {
    setAmendBody(contract?.renderedBody ?? "")
    setAmendTitle(contract?.title ?? "")
    setAmendNote("")
    setAmendError(null)
    setAmendOpen(true)
  }

  const handleAmend = async () => {
    if (!amendBody.trim()) {
      setAmendError(t("amendBodyRequired"))
      return
    }
    setAmendLoading(true)
    setAmendError(null)
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (orgId) headers["x-organization-id"] = String(orgId)

      const res = await fetch(`/api/v1/contracts/${params.id}/amend`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          renderedBody: amendBody.trim(),
          ...(amendNote.trim() ? { changeNote: amendNote.trim() } : {}),
          ...(amendTitle.trim() && amendTitle.trim() !== contract?.title
            ? { title: amendTitle.trim() }
            : {}),
        }),
      })
      const json = await res.json()
      if (!json.success) {
        setAmendError(t(amendRefusalKey(json.code) as never))
        return
      }
      setAmendOpen(false)
      await Promise.all([fetchContract(), fetchVersions()])
      toast.success(t("amendSuccess"))
      // An amendment of a contract in approval or approved is approved again (contract-safety.ts).
      if (json.data?.returnedToDraft) toast.info(t("safety.returnedToDraft"))
    } catch {
      setAmendError(t("amendError"))
    } finally {
      setAmendLoading(false)
    }
  }

  // ── E-sign display helpers ──────────────────────────────────────────────────

  const envelopeStatusBadge = (status: string) => {
    const map: Record<string, "default" | "secondary" | "destructive"> = {
      created: "secondary",
      sent: "default",
      in_progress: "default",
      completed: "default",
      declined: "destructive",
      voided: "destructive",
      expired: "destructive",
    }
    return map[status] ?? "secondary"
  }

  const signerStatusClass = (status: string) => {
    const base = "rounded-full px-2 py-0.5 text-[11px] font-medium"
    if (status === "signed") return `${base} bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200`
    if (status === "declined") return `${base} bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200`
    return `${base} bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200`
  }

  const envelopeStatusLabel = (status: string) => {
    const map: Record<string, string> = {
      created: t("esignStatusCreated"),
      sent: t("esignStatusSent"),
      in_progress: t("esignStatusInProgress"),
      completed: t("esignStatusCompleted"),
      declined: t("esignStatusDeclined"),
      voided: t("esignStatusVoided"),
      expired: t("esignStatusExpired"),
    }
    return map[status] ?? status
  }

  const signerStatusLabel = (status: string) => {
    const map: Record<string, string> = {
      pending: t("esignSignerPending"),
      sent: t("esignSignerSent"),
      viewed: t("esignSignerViewed"),
      signed: t("esignSignerSigned"),
      declined: t("esignSignerDeclined"),
    }
    return map[status] ?? status
  }

  const sourceLabel = (source: string) => {
    const map: Record<string, string> = {
      draft: t("versionsSourceDraft"),
      amendment: t("versionsSourceAmendment"),
      signed: t("versionsSourceSigned"),
      import: t("versionsSourceImport"),
    }
    return map[source] ?? source
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="animate-pulse">
          <div className="h-64 bg-muted rounded-lg" />
        </div>
      </div>
    )
  }

  if (!contract) {
    return (
      <ContractLoadProblem
        kind={loadProblem ?? "not_found"}
        onRetry={() => {
          setLoading(true)
          void fetchContract()
        }}
      />
    )
  }

  // Dates and moments in the language of the app, not of the browser (audit 2026-12-05).
  const formatDate = (d: string | null) => (d ? formatDateIn(d, locale, { day: "2-digit", month: "2-digit", year: "numeric" }) || "—" : "—")
  const formatMoment = (d: string | null) =>
    d ? formatDateIn(d, locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) || "—" : "—"

  // ── Create Invoice handler (Slice 7c) ────────────────────────────────────
  const handleCreateInvoice = async () => {
    if (!params.id || !orgId) return
    setCreateInvoiceLoading(true)
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (orgId) headers["x-organization-id"] = String(orgId)
      const res = await fetch(`/api/v1/contracts/${params.id}/create-invoice`, {
        method: "POST",
        headers,
      })
      const json = await res.json()
      if (json.success && json.data?.id) {
        setCreatedInvoiceId(json.data.id)
        // The money block and the next step read the chain: without this they kept «nothing invoiced» and offered the
        // same invoice again, which the server then refused as fully invoiced.
        setDocsReload((n) => n + 1)
        toast.success(t("createInvoiceSuccess"))
      } else {
        // The server's refusals in words (src/lib/clm/contract-money.ts), not its English.
        toast.error(json.code === "FULLY_INVOICED"
          ? tDocs("errFullyInvoiced")
          : json.code === "CONTRACT_NOT_IN_FORCE"
            ? tDocs("errInvoiceNotInForce")
            : json.code === "USE_PAYMENT_SCHEDULE"
              ? tDocs("errUsePaymentSchedule")
              : json.code === "MONTH_ALREADY_INVOICED"
                ? tDocs("errMonthAlreadyInvoiced")
                : t("createInvoiceError"))
      }
    } catch {
      toast.error(t("createInvoiceError"))
    } finally {
      setCreateInvoiceLoading(false)
    }
  }

  // ── «Простой вид» (decided in src/lib/clm/simple-card.ts) ────────────────
  const isAdminUser = userRole === "admin" || userRole === "superadmin"
  const canWriteContracts = Boolean(userRole && checkPermission(userRole as Role, "contracts", "write"))
  const canDeleteContracts = Boolean(userRole && checkPermission(userRole as Role, "contracts", "delete"))
  // «Отправить на подпись» exists only where the server takes it: an approved contract, or one in force.
  const signatureBlocked = getContractSignatureEligibilityError({ status: contract.status, signedAt: contract.signedAt ? new Date(contract.signedAt) : null }) !== null
  const canSendForSignature = canWriteContracts && !signatureBlocked
  /** What has to happen before this contract can go for signature, for someone who could send it. */
  const signatureWaitKey: string | null = !canWriteContracts || !signatureBlocked || contract.paperSignature
    ? null
    : contract.status === "draft" || contract.status === "pending_approval" || contract.status === "rejected"
      ? "esignWaitApproval"
      : contract.status === "approved"
        ? "esignWaitAlreadySigned"
        : "esignWaitClosed"
  const signingSummary = signingSummaryOf({ envelopes, paperSignedOn: contract.paperSignature ? (contract.signedAt ?? null) : null })
  const simpleStage = simpleStageOf({ status: contract.status, envelopes })
  // Auto-renewal (src/lib/clm/contract-auto-renewal.ts): what the tiles say, and whether today's one thing is to decide.
  const autoRenewal = autoRenewView(contract)
  const amountTerms = termsOfAmount(
    contract.valueAmount === null || contract.valueAmount === undefined ? null : Number(contract.valueAmount),
    contract.autoRenewTermAmount === null || contract.autoRenewTermAmount === undefined ? null : Number(contract.autoRenewTermAmount),
    contract.autoRenewCount,
  )
  const nextStep = nextStepOf({
    stage: simpleStage,
    isAdmin: isAdminUser,
    canWrite: canWriteContracts,
    canInvoice,
    autoRenewDecide: autoRenewal.state === "on" && autoRenewal.decide,
    deadline: deadlines?.urgent ?? null,
    documents: chainSummary === null ? null : buying ? "some" : chainSummary.advance ? "advance" : chainSummary.protocol || chainSummary.invoice ? "some" : "none",
    hasText: Boolean(contract.renderedBody?.trim()),
    protocolToSign: Boolean(chainSummary?.protocolToSign),
    terminationOffer: Boolean(contract.terminationOffer),
    invoice: chainSummary?.nextInvoice
      ? { draft: Boolean(chainSummary.nextInvoice.draft), refusal: chainSummary.nextInvoice.refusal }
      : null,
  })
  const letterInForce = contract.status === "active" || contract.status === "renewing"
  /** A claim about a deadline the other side missed — from the card's step or the deadline's own row. */
  const remindAbout = (deadline: { label: string; dueAt: string | null }) =>
    setLetterSeed({ kind: "claim", deadline: deadline.dueAt ? { label: deadline.label, dueAt: deadline.dueAt } : null })
  const signSummaryText =
    signingSummary.kind === "open"
      ? ts("sumSignOpen", { signed: signingSummary.signed, total: signingSummary.total })
      : signingSummary.kind === "signed"
        ? ts("sumSignDone", { date: cardDay(signingSummary.on) ?? "" })
        : signingSummary.kind === "paper"
          ? ts("sumSignPaper", { date: cardDay(signingSummary.on) ?? "" })
          : ts("sumSignNone")
  const stageRows: Array<{ status: string; comments?: string | null; createdAt?: string | null }> = Array.isArray(contract.approvalStages) ? contract.approvalStages : []
  const pendingSince = cardDay(stageRows.find((stage) => stage.status === "pending")?.createdAt ?? null)
  const returnRemark = simpleStage === "rejected" ? (stageRows.find((stage) => stage.status === "rejected")?.comments?.trim() || null) : null

  /** One stage, the director's: what «ask the director» and a director's own «send for signature» both file. */
  const fileDirectorApproval = async (): Promise<boolean> => {
    const res = await fetch(`/api/v1/contracts/${contract.id}/submit-for-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stages: [{ label: ts("directorStage"), approvers: [{ assigneeRole: "admin" }], mode: "all" }] }),
    })
    const json = await res.json().catch(() => null)
    return Boolean(res.ok && json?.success)
  }
  // Why the last decision was refused, for the words of its toast: «you sent it yourself» is not «try again».
  const lastDecision: { code: unknown } = { code: null }
  const decideApproval = async (decision: "approve" | "reject", reason?: string): Promise<boolean> => {
    const order = Number(contract.currentApprovalStage) || 1
    const res = await fetch(`/api/v1/contracts/${contract.id}/approvals/${order}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, ...(reason ? { reason } : {}) }),
    })
    const json = await res.json().catch(() => null)
    lastDecision.code = res.ok ? null : (json?.code ?? null)
    return Boolean(res.ok && json?.success)
  }
  const decisionRefusal = (fallback: string) => (lastDecision.code === "OWN_CONTRACT_APPROVAL" ? t("approvalErrOwnContract") : fallback)
  /** A draft with a field still in braces goes nowhere: neither to the director nor to a signer. */
  const blockedByUnresolved = (): boolean => {
    const unresolved = findResidualVars(contract.renderedBody)
    if (unresolved.length === 0) return false
    toast.error(t("unresolvedVarsBlock", { vars: unresolved.slice(0, 5).join(", ") }))
    return true
  }
  /** «Пусть продлевается» and «Включить снова»: one request each, no window. */
  const sendAutoRenewal = async (action: "keep" | "resume") => {
    setAutoRenewBusy(true)
    try {
      const res = await fetch(`/api/v1/contracts/${params.id}/auto-renewal`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) {
        await fetchContract()
        toast.success(t(action === "keep" ? "autoRenew.keptToast" : "autoRenew.resumedToast"))
      } else {
        toast.error(t("autoRenew.errFailed"))
      }
    } catch {
      toast.error(t("autoRenew.errFailed"))
    } finally {
      setAutoRenewBusy(false)
    }
  }
  /** The pack is made: the chain reads it again with the new documents lit, and the card says how many. */
  const onPackMade = (made: PackMade) => {
    const ids = [made.protocol?.id, made.invoice?.id, made.act?.id].filter((id): id is string => Boolean(id))
    setPackOpen(false)
    setPackMade(ids)
    setDocsReload((n) => n + 1)
    toast.success(tPack("madeToast", { count: ids.length }))
    openSimpleSection("simple-docs")
  }
  const handleNextAction = async (action: Exclude<NextAction, "paper" | "reopen" | "return">) => {
    if (action === "stop_auto_renewal") return setAutoRenewDialog("stop")
    if (action === "keep_auto_renewal") return void sendAutoRenewal("keep")
    if (action === "letter_non_renewal") return setLetterSeed({ kind: "non_renewal" })
    if (action === "remind_client") return deadlines?.urgent ? remindAbout(deadlines.urgent) : setLetterSeed({ kind: "claim" })
    if (action === "show_deadlines") return openSimpleSection("simple-deadlines")
    if (action === "make_documents") return setPackOpen(true)
    if (action === "terminate_by_letter" && contract.terminationOffer) {
      setTerminatePreset({
        date: contract.terminationOffer.date,
        reason: "mutual_agreement",
        note: t("closing.noteFromLetter", { number: contract.terminationOffer.letter }),
      })
      return setTerminateOpen(true)
    }
    if (action === "write_text") return router.push(`/contracts/${contract.id}/editor`)
    // Nothing without text goes to the director or to a signer: there would be nothing to sign.
    if ((action === "send_for_signature" || action === "ask_approval") && !contract.renderedBody?.trim()) return void toast.error(ts("errNoText"))
    if (action === "show_signing") return openSimpleSection("simple-sign")
    if (action === "show_documents") return openSimpleSection("simple-docs")
    if (action === "create_invoice") return void handleCreateInvoice()
    if (action === "open_invoice") {
      const draft = chainSummary?.nextInvoice?.draft
      return draft ? router.push(`/invoices/${draft.id}`) : openSimpleSection("simple-docs")
    }
    if (action === "send_for_signature" && contract.status !== "draft") return openEsignDialog()
    if ((action === "send_for_signature" || action === "ask_approval") && blockedByUnresolved()) return
    setNextBusy(action)
    try {
      if (action === "ask_approval") {
        const asked = await fileDirectorApproval()
        await fetchContract()
        if (asked) toast.success(ts("askedToast"))
        else toast.error(ts("errAsk"))
      } else if (action === "approve") {
        const approved = await decideApproval("approve")
        await fetchContract()
        if (approved) toast.success(ts("approvedToast"))
        else toast.error(decisionRefusal(ts("errApprove")))
      } else if (action === "send_for_signature") {
        // The director's own draft: the approval is filed and recorded as theirs, then the signing window opens.
        const outcome = await approveOwnDraft({ file: fileDirectorApproval, approve: () => decideApproval("approve") })
        await fetchContract()
        if (outcome === "not_filed") toast.error(ts("errAsk"))
        else if (outcome === "not_approved") toast.error(decisionRefusal(ts("errApprove")))
        else openEsignDialog()
      }
    } catch {
      toast.error(ts("errAsk"))
    } finally {
      setNextBusy(null)
    }
  }
  const handleReturnWithRemark = async (reason: string) => {
    setNextBusy("return")
    try {
      const returned = await decideApproval("reject", reason)
      await fetchContract()
      if (returned) toast.success(ts("returnedToast"))
      else toast.error(decisionRefusal(ts("errReturn")))
    } catch {
      toast.error(ts("errReturn"))
    } finally {
      setNextBusy(null)
    }
  }

  // "Submit for approval" button visible when status is draft
  const canSubmitForApproval = contract.status === "draft"

  // "Amend" button visible when contract is active (Slice 4a)
  const canAmend = ["draft", "pending_approval", "approved", "active", "renewing"].includes(contract.status)

  // Localized status labels (mirror of the list page map) so the header/detail
  // badges show "Pending Approval" / "Renewing" / "Terminated" instead of the
  // raw enum string. Falls back to the raw status for any unmapped value.
  const statusLabels: Record<string, string> = {
    draft: t("statusDraft"),
    pending_approval: t("statusPendingApproval"),
    approved: t("statusApproved"),
    rejected: t("statusRejected"),
    cancelled: t("statusCancelled"),
    active: t("statusActive"),
    expired: t("statusExpired"),
    renewed: t("statusRenewed"),
    renewing: t("statusRenewing"),
    terminated: t("statusTerminated"),
  }

  // The signature block's buttons: beside the card's title in the full view, beside the tab's in the simple one.
  const signActions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="ghost"
        className="h-7 w-7 p-0 text-muted-foreground"
        onClick={fetchEnvelopes}
        disabled={envelopesLoading}
        title={t("esignRefresh")}
      >
        <RefreshCw className={`h-3.5 w-3.5 ${envelopesLoading ? "animate-spin" : ""}`} />
      </Button>
      {/* Drawn only where the server would take it (src/lib/clm/signature-eligibility.ts) and only for
          someone who edits contracts; otherwise the block says below what has to happen first. */}
      {canSendForSignature && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          onClick={openEsignDialog}
          data-testid="esign-send-open"
        >
          <Send className="h-3 w-3 mr-1" />
          {t("esignSendForSignature")}
        </Button>
      )}
      <ContractPaperSignatureButton
        contractId={contract.id}
        status={contract.status}
        role={userRole}
        endDate={contract.endDate ?? null}
        onSigned={() => { void fetchContract(); void fetchEnvelopes() }}
      />
    </div>
  )
  // What each tab says without being opened (contract-simple-view.tsx, ContractSimpleSection).
  const signTabBadge: SimpleTabBadge | null =
    signingSummary.kind === "open" ? { text: `${signingSummary.signed}/${signingSummary.total}`, tone: "wait" }
      : signingSummary.kind === "signed" || signingSummary.kind === "paper" ? { text: "✓", tone: "ok" }
        : null
  const docsTabBadge: SimpleTabBadge | null =
    money && money.debt > 0 ? { text: `${moneyText(money.debt)} ${money.currency}`, tone: money.overdue > 0 ? "bad" : "wait" }
      : money && money.invoicedCount > 0 ? { text: String(money.invoicedCount) }
        : null
  const deadlinesTabBadge: SimpleTabBadge | null =
    !deadlines ? null
      : deadlines.overdue > 0 ? { text: String(deadlines.overdue), tone: "bad" }
        : deadlines.open > 0 ? { text: String(deadlines.open) }
          : null

  // «Daha çox» of the card: what is done now and then, each with a line of what it does.
  const contractMoreItems: MoreItem[] = [
    ...(canWriteContracts ? [{ id: "editor", label: t("openEditor"), sub: t("actions.editorSub"), icon: <PenLine />, onClick: () => router.push(`/contracts/${contract.id}/editor`), testId: "contract-menu-editor" }] : []),
    // the words of a signed contract are the administrator's to correct (contract-safety-rules.ts)
    ...(canWriteContracts && canAmend && !signedTextRefusal({ status: contract.status, signedAt: contract.signedAt ?? null }, userRole ?? "")
      ? [{ id: "amend", label: t("amendContract"), sub: t("actions.amendSub"), icon: <FilePen />, onClick: openAmendDialog, testId: "contract-menu-amend" }] : []),
    // Create / view the invoice — finance users of an organization with Finance.
    ...(canInvoice ? [createdInvoiceId
      ? { id: "invoice", label: t("viewInvoice"), sub: t("actions.viewInvoiceSub"), icon: <FileText />, onClick: () => router.push(`/invoices/${createdInvoiceId}`), testId: "contract-menu-invoice" }
      : { id: "invoice", label: createInvoiceLoading ? t("createInvoiceCreating") : t("createInvoice"), sub: t("actions.createInvoiceSub"), icon: <Plus />, onClick: () => { if (!createInvoiceLoading) void handleCreateInvoice() }, testId: "contract-menu-invoice" }] : []),
    ...(canWriteContracts && canTerminate(contract) ? [{ id: "terminate", label: t("closing.terminateMenu"), sub: t("actions.terminateSub"), icon: <FileX />, onClick: () => setTerminateOpen(true), danger: true, testId: "contract-terminate-open" }] : []),
    ...(canWriteContracts && canCancel(contract) ? [{ id: "cancel", label: t("closing.cancelMenu"), sub: t("actions.cancelSub"), icon: <Ban />, onClick: () => setCancelOpen(true), danger: true, testId: "contract-cancel-open" }] : []),
    ...(!canDeleteContracts ? [] : deleteRefusal({ status: contract.status, signedAt: contract.signedAt ?? null })
      // A signed contract — or one ever in force — is terminated or cancelled, not deleted.
      ? [{ id: "delete", label: tc("delete"), sub: t("safety.deleteLocked"), icon: <Lock />, onClick: () => toast.info(t("safety.deleteLocked")), testId: "contract-delete-locked" }]
      : [{ id: "delete", label: tc("delete"), sub: t("actions.deleteSub"), icon: <Trash2 />, onClick: () => setDeleteOpen(true), danger: true, testId: "contract-menu-delete" }]),
  ]

  return (
    <ContractSimpleTabs>
    {/* The simple view places its blocks by `order`: a flex column, not margins between siblings. */}
    <div className={simple ? "flex flex-col gap-4" : "space-y-6"} data-contract-view={simple ? "simple" : "full"}>
      {/* In the simple view on a phone the header's two halves are blocks of the page (`contents`), so its
          buttons can stand under the figures and «what to do now» comes right after the title
          (owner 2026-12-01, mock «Договоры на телефоне»). From `sm` up it is one row, as before. */}
      <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4", simple && "max-sm:contents")}>
        <div className="flex min-w-0 flex-1 items-center gap-4">
        <Button variant="ghost" size="icon" className="shrink-0" aria-label={t("backToContracts")} onClick={() => router.push("/contracts")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3">
            <div className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary sm:flex">
              <FileText className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold tracking-tight leading-tight line-clamp-3 break-words sm:text-2xl sm:line-clamp-2" title={contract.title}>{contract.title}</h1>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span className="break-all">{contract.contractNumber || "—"}</span>
                {/* the other side, a link to its card with the «Договоры» tab (owner 2026-12-02); without CRM —
                    its card in «Договоры → Контрагенты» (owner 2026-12-03) instead of a link into «module off» */}
                {contract.companyId && contract.company?.name && (
                  <Link
                    href={companyCardOpens ? `/companies/${contract.companyId}?tab=contracts` : `/contracts/counterparties/company/${contract.companyId}`}
                    className="font-semibold text-primary hover:underline"
                    data-testid="contract-company-link"
                  >
                    {contract.company.name}
                  </Link>
                )}
                {/* a contract with a private person: the person is the other side */}
                {!contract.companyId && contract.contactId && contract.contact?.fullName && (
                  <Link
                    href={companyCardOpens ? `/contacts/${contract.contactId}?tab=contracts` : `/contracts/counterparties/person/${contract.contactId}`}
                    className="font-semibold text-primary hover:underline"
                    data-testid="contract-person-link"
                  >
                    {contract.contact.fullName}
                  </Link>
                )}
                <Badge variant={statusColors[contract.status] || "secondary"}>{statusLabels[contract.status] || contract.status}</Badge>
                <MadeThrough type="contract" id={contract.id} />
                <HelpButton slug="contract-detail" variant="label" />
                {canWriteContracts && (
                  <RecordEditButton
                    className="h-8"
                    label={tc("edit")}
                    hint={t("actions.editSub")}
                    onClick={() => router.push(contractEditHref({ id: contract.id, status: contract.status, signedAt: contract.signedAt ?? null }))}
                    testId="contract-edit-open"
                  />
                )}
              </div>
              {/* Slice-3 piece-4.5: provenance backlink when this contract
                  was auto-spawned from an accepted Quote. Renders as a
                  small chip below the contract number so it's discoverable
                  without dominating the header. */}
              {(buying || contract.origin) && !contract.spawnedFromQuoteId && (
                <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm" data-testid="contract-origin">
                  {buying && <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-900 dark:bg-sky-500/20 dark:text-sky-200">{ti("side.buy")}</span>}
                  {contract.origin?.href && <Link href={contract.origin.href} className="font-semibold text-orange-800 underline-offset-4 hover:underline dark:text-orange-300">{ti("from", { source: ti(`source.${contract.origin.source}` as never), number: contract.origin.number })}</Link>}
                </p>
              )}
              {contract.spawnedFromQuoteId && (
                <Link
                  href={`/quotes/${contract.spawnedFromQuoteId}`}
                  className="inline-flex items-center gap-1.5 mt-1.5 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/40 rounded px-2 py-0.5 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 transition-colors"
                  title={t("spawnedFromQuoteHint")}
                >
                  <Sparkles className="h-3 w-3" />
                  {t("spawnedFromQuote")}
                </Link>
              )}
            </div>
          </div>
        </div>
        </div>
      </div>

      {/* ── Under the title: the frequent actions as tiles, the rare ones under «Daha çox» (owner 2026-12-15,
          src/components/record-actions). In the simple view the one thing to do is «what to do now» below;
          on a phone this bar stands under the figures. ── */}
      <RecordActionBar tourId="contract-actions" className={cn(simple && "max-sm:order-3")}>
        {/* Primary CTA of the full view — only "Submit for Approval" earns the filled slot. */}
        {canWriteContracts && canSubmitForApproval && !simple && (
          <NextStepAction
            label={t("submitForApproval")}
            icon={<CheckSquare />}
            testId="contract-submit-approval"
            onClick={() => {
              // Step 5: block approval while the body still has unresolved {{vars}}.
              const unresolved = findResidualVars(contract.renderedBody)
              if (unresolved.length > 0) {
                toast.error(t("unresolvedVarsBlock", { vars: unresolved.slice(0, 5).join(", ") }))
                return
              }
              setApprovalOpen(true)
              setApprovalError(null)
            }}
          />
        )}
        {/* A rejected contract goes back to draft to be fixed and sent again. */}
        {canWriteContracts && !simple && contract.status === "rejected" && (
          <div className="flex items-center"><ContractReopenButton contractId={contract.id} onDone={() => { void fetchContract() }} /></div>
        )}
        {/* «Müzakirə»: what colleagues say about this contract; the other side never sees it. */}
        <RecordDiscussion record="contract" look="tile" feature="contract.discussion" recordId={contract.id} title={[contract.contractNumber, contract.title].filter(Boolean).join(" · ")} />
        <ActionTile
          testId="contract-view-document"
          icon={<FileText />}
          tint="blue"
          title={t("viewDocument")}
          sub={t("actions.viewDocumentSub")}
          onClick={() => setDocOpen(true)}
        />
        {/* «Письмо клиенту»: refusal to renew, termination, claim — only about a contract in force. */}
        {canWriteContracts && letterInForce && (
          <ActionTile
            testId="contract-letter-open"
            icon={<Mail />}
            tint="green"
            title={t("letterToClient")}
            sub={t("actions.letterSub")}
            onClick={() => setLetterSeed({ kind: contract.endDate ? "non_renewal" : "claim" })}
          />
        )}
        {/* A contract in force or ended, with no renewal open, can be renewed. */}
        {canWriteContracts && canRenew(contract as RenewalContract) && (
          <ActionTile
            testId="contract-renew-open"
            icon={<RefreshCw />}
            tint="orange"
            title={t("renewal.renew")}
            sub={t("actions.renewSub")}
            hint={t("renewal.renewHint")}
            onClick={() => setRenewOpen(true)}
          />
        )}
        {/* «Daha çox»: each item drawn only for the person the server would let do it (audit 2026-12-05). */}
        <MoreActions testId="contract-menu-open" items={contractMoreItems} />
      </RecordActionBar>

      <ContractClosingBanner
        contractId={contract.id}
        state={{
          status: contract.status,
          terminationDate: contract.terminationDate ?? null,
          terminationReason: contract.terminationReason ?? null,
          closeNote: contract.closeNote ?? null,
          closedAt: contract.closedAt ?? null,
        }}
        info={(contract.closing as ContractClosingInfo | null) ?? null}
        onChanged={() => { void fetchContract() }}
        canWrite={canWriteContracts}
      />
      <ContractRenewalBanner contract={contract as RenewalContract} onRenew={() => setRenewOpen(true)} canRenew={canWriteContracts} />
      <ContractRenewDialog
        key={`renew-${contract.id}`}
        open={canWriteContracts && (renewOpen || (renewAsked && canRenew(contract as RenewalContract) && !renewDismissed))}
        onOpenChange={(next) => { setRenewOpen(next); if (!next) setRenewDismissed(true) }}
        contract={contract as RenewalContract}
      />
      <ContractLetterDialog
        open={letterSeed !== null}
        onOpenChange={(next) => { if (!next) setLetterSeed(null) }}
        contractId={contract.id}
        seed={letterSeed}
        onSent={() => { setLettersSent((n) => n + 1); void fetchContract() }}
      />
      <ContractTerminateDialog
        key={`terminate-${terminatePreset?.date ?? "menu"}`}
        open={terminateOpen}
        onOpenChange={(next) => { setTerminateOpen(next); if (!next) setTerminatePreset(null) }}
        contractId={contract.id}
        endDate={contract.endDate ?? null}
        preset={terminatePreset}
        onDone={() => { void fetchContract(); void fetchEnvelopes() }}
      />
      <ContractCancelDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        contractId={contract.id}
        onDone={() => { void fetchContract(); void fetchEnvelopes() }}
      />

      {/* «Продлён автоматически» — for a month after the term moved by itself; in both views. */}
      <div style={{ order: 1 }} className="empty:hidden">
        <ContractAutoRenewedBanner contract={contract} />
      </div>
      <ContractAutoRenewalDialogs
        contract={contract}
        dialog={autoRenewDialog}
        onClose={() => setAutoRenewDialog(null)}
        onDone={(outcome) => {
          setAutoRenewDialog(null)
          void fetchContract()
          if (outcome.returnedToDraft) toast.info(t("safety.returnedToDraft"))
          else toast.success(t(outcome.action === "stop" ? "autoRenew.stoppedToast" : "autoRenew.savedToast"))
        }}
      />

      {simple && (
        <>
          {/* Order of the simple card. A desktop: track 1, figures 2, «what to do now» 3. A phone:
              «what to do now» 1, track and figures 2, the header's buttons 3 — the sections stay 4–7. */}
          <div className="order-2 sm:order-1">
            <ContractStageTrack stage={simpleStage} signing={signingSummary} endDate={contract.endDate ?? null} />
          </div>
          <div className="order-2">
            <ContractSimpleTiles
              valueAmount={contract.valueAmount === null || contract.valueAmount === undefined ? null : Number(contract.valueAmount)}
              currency={contract.currency ?? null}
              startDate={contract.startDate ?? null}
              endDate={contract.endDate ?? null}
              signing={signingSummary}
              money={money}
              canSeeMoney={canInvoice}
              autoRenew={autoRenewal}
              amountTerms={amountTerms}
              signingKnown={envelopesRead || Boolean(contract.paperSignature)}
              moneyKnown={moneyRead}
              moneyFailed={moneyFailed}
            />
          </div>
          <div className="order-1 sm:order-3">
            {packOpen ? (
              <ContractDocumentPack contractId={contract.id} onClose={() => setPackOpen(false)} onMade={onPackMade} />
            ) : (
              <ContractNextStep
                step={nextStep}
                values={
                  // a deadline the step names: what, its day, and days late or left
                  nextStep && deadlines?.urgent && ["nextTheirOverdue", "nextOurOverdue", "nextDeadlineSoon"].includes(nextStep.text)
                    ? { name: deadlines.urgent.label, date: deadlines.urgent.due, days: Math.abs(deadlines.urgent.days) }
                    // the draft invoice the step asks to send: its number
                    : nextStep?.text === "nextSendInvoice"
                    ? { name: chainSummary?.nextInvoice?.draft?.invoiceNumber ?? "" }
                    // the letter proposing to end it, and its day
                    : nextStep?.text === "nextTerminationOffer" && contract.terminationOffer
                    ? { name: contract.terminationOffer.letter, date: cardDay(contract.terminationOffer.date) }
                    : {
                      name: signingSummary.waitingFor,
                      // a contract that renews by itself: the last day to object, days to it, and the end it will get
                      date: autoRenewal.state === "on" && autoRenewal.decide ? cardDay(autoRenewal.deadline) : pendingSince,
                      days: autoRenewal.state === "on" ? autoRenewal.daysToDeadline : null,
                      until: autoRenewal.state === "on" ? cardDay(autoRenewal.nextEnd) : null,
                    }
                }
                busy={nextBusy ?? (autoRenewBusy ? "keep_auto_renewal" : null)}
                onAction={(action) => { void handleNextAction(action) }}
                onReturn={(reason) => { void handleReturnWithRemark(reason) }}
                detail={returnRemark ? ts("returnRemark", { remark: returnRemark }) : null}
                paperSlot={
                  <ContractPaperSignatureButton
                    contractId={contract.id}
                    status={contract.status}
                    role={userRole}
                    endDate={contract.endDate ?? null}
                    onSigned={() => { void fetchContract(); void fetchEnvelopes() }}
                  />
                }
                reopenSlot={<ContractReopenButton contractId={contract.id} onDone={() => { void fetchContract() }} />}
              />
            )}
          </div>
        </>
      )}
      {!simple && (() => {
        const daysActive = contract.startDate
          ? Math.floor((Date.now() - new Date(contract.startDate).getTime()) / 86400000)
          : null
        const daysLeft = contract.endDate
          ? Math.floor((new Date(contract.endDate).getTime() - Date.now()) / 86400000)
          : null
        return (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <ColorStatCard
              label={tc("daysActive")}
              value={daysActive !== null ? daysActive : "—"}
              icon={<Clock className="h-4 w-4" />}
            />
            <ColorStatCard
              label={tc("value")}
              value={contract.valueAmount ? amountWithCurrency(cardAmount(Number(contract.valueAmount), locale), contract.currency) : "—"}
              icon={<DollarSign className="h-4 w-4" />}
              hint={t("hintColAmount")}
            />
            <ColorStatCard
              label={tc("type")}
              value={contractTypeLabel(t, contract.type)}
              icon={<Hash className="h-4 w-4" />}
              hint={t("hintColType")}
            />
            <ColorStatCard
              label={tc("daysLeft")}
              value={daysLeft !== null ? (daysLeft < 0 ? t("expired") : `${daysLeft}`) : "—"}
              icon={<AlertTriangle className="h-4 w-4" />}
              hint={t("hintColDates")}
            />
          </div>
        )
      })()}

      {/* ── Document chain: contract → price protocol → invoices → acts ── */}
      <ContractSimpleSection
        simple={simple}
        id="simple-docs"
        order={5}
        title={ts("secDocs")}
        hint={ts("hintSecDocs")}
        summary={money && money.invoicedCount > 0 ? ts("sumDocsInvoices", { count: money.invoicedCount }) : ts("sumDocs")}
        badge={docsTabBadge}
        defaultOpen={simpleStage === "active"}
      >
        {packOpen && !simple && (
          <div className="mb-3">
            <ContractDocumentPack contractId={contract.id} onClose={() => setPackOpen(false)} onMade={onPackMade} />
          </div>
        )}
        <ContractDocumentsChain
          contractId={contract.id}
          canWrite={canWriteContracts}
          canInvoice={canInvoice}
          onMoney={(next) => { setMoney(next); setMoneyRead(true); setMoneyFailed(false) }}
          onLoadFailed={() => setMoneyFailed(true)}
          onSummary={setChainSummary}
          onMakePack={packOpen ? undefined : () => setPackOpen(true)}
          fresh={packMade}
          reloadKey={docsReload}
        />
      </ContractSimpleSection>

      {/* ── Deadlines and obligations (src/components/contracts/contract-deadlines.tsx) ── */}
      <ContractSimpleSection
        simple={simple}
        id="simple-deadlines"
        order={5}
        title={td("sectionTitle")}
        label={ts("tabDeadlines")}
        badge={deadlinesTabBadge}
        hint={td("sectionHint")}
        summary={
          deadlines === null ? null
            : deadlines.overdue > 0 ? td("sumOverdue", { overdue: deadlines.overdue, open: deadlines.open })
              : deadlines.open > 0 ? (deadlines.next ? td("sumOpenNext", { open: deadlines.open, date: deadlines.next }) : td("sumOpen", { open: deadlines.open }))
                : td("sumNone")
        }
        defaultOpen={simpleStage === "active" && (deadlines?.overdue ?? 0) > 0}
      >
        {simple ? (
          <ContractDeadlines contractId={contract.id} canWrite={canWriteContracts} canDelete={canDeleteContracts} currentUserId={session?.user?.id ?? null} onSummary={setDeadlines} onRemind={letterInForce ? remindAbout : undefined} />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{td("sectionTitle")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ContractDeadlines contractId={contract.id} canWrite={canWriteContracts} canDelete={canDeleteContracts} currentUserId={session?.user?.id ?? null} onSummary={setDeadlines} onRemind={letterInForce ? remindAbout : undefined} />
            </CardContent>
          </Card>
        )}
      </ContractSimpleSection>

      {!simple && <AdvisorRecordWidget entityType="contract" entityId={contract.id} orgId={orgId ? String(orgId) : undefined} title={t("advisorRiskTitle")} />}

      <ContractSimpleSection simple={simple} id="simple-details" order={7} title={ts("secDetails")} hint={ts("hintSecDetails")} summary={[contract.company?.name, contract.deal?.name].filter(Boolean).join(" · ") || ts("sumDetails")}>
      <Card>
        {!simple && (
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-1">{tc("details")} <InfoHint text={t("pageDescription")} size={12} /></CardTitle>
          </CardHeader>
        )}
        <CardContent className="space-y-3 text-sm">
          <ContractAutoRenewalBlock
            contract={contract}
            canWrite={canWriteContracts}
            isAdmin={isAdminUser}
            busy={autoRenewBusy}
            onOpen={setAutoRenewDialog}
            onResume={() => { void sendAutoRenewal("resume") }}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <span className="text-muted-foreground">{t("number")}:</span>
              <span className="ml-2 font-medium break-all">{contract.contractNumber || "—"}</span>
            </div>
            <div className="min-w-0">
              <span className="text-muted-foreground">{tc("type")}:</span>
              <span className="ml-2 font-medium">{contractTypeLabel(t, contract.type)}</span>
            </div>
            <div>
              <span className="text-muted-foreground">{tc("status")}:</span>
              <Badge variant={statusColors[contract.status] || "secondary"} className="ml-2">{statusLabels[contract.status] || contract.status}</Badge>
            </div>
            <div>
              <span className="text-muted-foreground">{tc("currency")}:</span>
              <span className="ml-2 font-medium">{contract.currency || "—"}</span>
            </div>
          </div>
          {contract.notes && (
            <div className="pt-4 border-t">
              <span className="text-muted-foreground">{tc("notes")}:</span>
              <p className="mt-1 whitespace-pre-wrap">{contract.notes}</p>
            </div>
          )}
        </CardContent>
      </Card>
      </ContractSimpleSection>

      <ContractSimpleSection
        simple={simple}
        id="simple-history"
        order={7}
        title={th("sectionTitle")}
        hint={th("sectionHint")}
        summary={latestEvent === undefined ? null : latestEvent ?? th("sumNone")}
      >
        {simple ? (
          <ContractHistory key={`history-${lettersSent}-${docsReload}`} contractId={contract.id} onLatest={setLatestEvent} />
        ) : (
          <Card>
            <CardHeader><CardTitle className="text-base">{th("sectionTitle")}</CardTitle></CardHeader>
            <CardContent><ContractHistory key={`history-${lettersSent}-${docsReload}`} contractId={contract.id} onLatest={setLatestEvent} /></CardContent>
          </Card>
        )}
      </ContractSimpleSection>

      {/* ── Approval Chain (parallel levels — Slice 3e-2) ───────────── */}
      {!simple && Array.isArray(contract.approvalStages) && contract.approvalStages.length > 0 && (() => {
        // Group stages by order (= level)
        type StageRow = {
          id: string
          order: number
          label: string
          status: string
          assigneeUserId?: string | null
          assigneeRole?: string | null
          parallelMode?: string | null
          quorumThreshold?: number | null
          slaHours?: number | null
          dueAt?: string | null
          escalationLevel?: number
          decidedAt?: string | null
        }
        const allStages: StageRow[] = contract.approvalStages
        const orderValues: number[] = [...new Set(allStages.map((s: StageRow) => s.order))].sort((a: number, b: number) => a - b)

        const currentLevel = contract.currentApprovalStage as number | null
        const userId = session?.user?.id as string | undefined
        const userRole = session?.user?.role as string | undefined

        return (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <CheckSquare className="h-4 w-4 text-muted-foreground" />
                {t("approvalChainTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {orderValues.map((order: number) => {
                const levelStages = allStages.filter((s: StageRow) => s.order === order)
                const firstStage = levelStages[0]
                const mode: string = firstStage.parallelMode ?? "all"
                const quorum: number | null = firstStage.quorumThreshold ?? null
                const levelSize = levelStages.length
                const isCurrentLevel = currentLevel === order
                const now = Date.now()

                // Mode label
                const modeLabel =
                  mode === "any"
                    ? t("approvalModeAny")
                    : mode === "quorum" && quorum != null
                    ? t("approvalModeQuorum", { k: quorum, n: levelSize })
                    : t("approvalModeAll")

                // Level overall status
                const levelStatuses = levelStages.map((s: StageRow) => s.status)
                const allApproved = levelStatuses.every((s: string) => s === "approved")
                const anyRejected = levelStatuses.some((s: string) => s === "rejected")
                const hasPending = levelStatuses.some((s: string) => s === "pending")

                const levelStatusBadge = allApproved
                  ? "default"
                  : anyRejected
                  ? "destructive"
                  : hasPending
                  ? "outline"
                  : "secondary"
                const levelStatusText = allApproved
                  ? "approved"
                  : anyRejected
                  ? "rejected"
                  : hasPending
                  ? "pending"
                  : "skipped"

                // A pending level the chain hasn't reached yet: hint WHY there
                // are no approve buttons on it (they appear when it goes current).
                const isWaitingTurn = hasPending && currentLevel != null && order > currentLevel

                return (
                  <div
                    key={order}
                    className={`rounded-md border ${isCurrentLevel ? "border-primary/40 bg-primary/5" : ""}`}
                    title={isWaitingTurn ? t("approvalWaitingTurn") : undefined}
                  >
                    {/* Level header */}
                    <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm border-b border-border/50">
                      <span className="text-muted-foreground w-5 text-xs font-medium">{order}.</span>
                      <span className="min-w-0 flex-1 basis-32 font-medium break-words">{firstStage.label}</span>
                      {levelSize > 1 && (
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          <Users className="h-3 w-3" /> {levelSize}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">{modeLabel}</span>
                      {firstStage.slaHours && (
                        <span className="text-xs text-muted-foreground">{t("approvalSlaShort", { hours: firstStage.slaHours })}</span>
                      )}
                      <Badge variant={levelStatusBadge} className="text-xs capitalize">
                        {t(APPROVAL_STATUS_KEYS[levelStatusText])}
                      </Badge>
                    </div>

                    {/* Per-approver rows */}
                    <div className="divide-y divide-border/30">
                      {levelStages.map((stage: StageRow) => {
                        const isOverdue =
                          stage.status === "pending" &&
                          stage.dueAt &&
                          new Date(stage.dueAt).getTime() <= now
                        const escalationLv = stage.escalationLevel ?? 0

                        // Can the current user act on this stage?
                        const isAssignedToMe =
                          stage.assigneeUserId != null && stage.assigneeUserId === userId
                        const isRoleMatch =
                          stage.assigneeRole != null && stage.assigneeRole === userRole
                        const isUnassigned =
                          !stage.assigneeUserId && !stage.assigneeRole
                        const isAdmin = userRole === "admin" || userRole === "superadmin"
                        // An actionable stage: pending at the current level. Eligibility
                        // (who may decide) is layered on top — and while the next-auth
                        // session is still hydrating, userRole is undefined, which used
                        // to hide the buttons entirely and read as "there is no approval"
                        // (server-side auth re-checks anyway, so showing disabled buttons
                        // during hydration leaks nothing).
                        const couldAct = stage.status === "pending" && isCurrentLevel
                        const sessionLoading = sessionStatus === "loading"
                        const canAct =
                          couldAct &&
                          (isAdmin || isAssignedToMe || isRoleMatch || (isUnassigned && userRole === "manager"))
                        const showActions = canAct || (couldAct && sessionLoading)

                        const isActing = approvalActionLoading === stage.id

                        return (
                          <div
                            key={stage.id}
                            className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm pl-8"
                          >
                            <span className="min-w-0 flex-1 basis-32 text-xs text-muted-foreground">
                              {stage.assigneeRole
                                ? (APPROVAL_ROLE_KEYS[stage.assigneeRole] ? t(APPROVAL_ROLE_KEYS[stage.assigneeRole]) : stage.assigneeRole)
                                : stage.assigneeUserId
                                ? t("approvalAssignedUser")
                                : t("approvalAnyManager")}
                            </span>
                            {isOverdue && escalationLv === 0 && (
                              <Badge variant="destructive" className="text-xs">{t("approvalOverdue")}</Badge>
                            )}
                            {isOverdue && escalationLv > 0 && (
                              <Badge variant="destructive" className="text-xs">
                                {t("approvalEscalated", { level: escalationLv })}
                              </Badge>
                            )}
                            {stage.decidedAt && (
                              <span className="text-xs text-muted-foreground">
                                {formatDate(stage.decidedAt)}
                              </span>
                            )}
                            <Badge
                              variant={
                                stage.status === "approved"
                                  ? "default"
                                  : stage.status === "rejected"
                                  ? "destructive"
                                  : stage.status === "pending"
                                  ? "outline"
                                  : "secondary"
                              }
                              className="text-xs capitalize"
                            >
                              {APPROVAL_STATUS_KEYS[stage.status] ? t(APPROVAL_STATUS_KEYS[stage.status]) : stage.status}
                            </Badge>
                            {showActions && (
                              <div className="flex gap-1.5 ml-1">
                                {/* Explicit labeled actions: the old 24px ghost icons
                                    read as "no approve control here" (user report). */}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 gap-1 px-2 text-xs text-green-700 border-green-300 hover:bg-green-50 hover:text-green-800 dark:text-green-400 dark:border-green-900 dark:hover:bg-green-950"
                                  disabled={isActing || sessionLoading}
                                  onClick={() => handleDecideStage(stage.id, stage.order, "approve")}
                                  title={t("approvalApproveAction")}
                                >
                                  <ThumbsUp className="h-3.5 w-3.5" />
                                  {t("approvalApproveAction")}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 gap-1 px-2 text-xs text-destructive border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                                  disabled={isActing || sessionLoading}
                                  onClick={() => handleDecideStage(stage.id, stage.order, "reject")}
                                  title={t("approvalRejectAction")}
                                >
                                  <ThumbsDown className="h-3.5 w-3.5" />
                                  {t("approvalRejectAction")}
                                </Button>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
              {approvalError && (
                <p className="text-sm text-destructive">{approvalError}</p>
              )}
            </CardContent>
          </Card>
        )
      })()}

      {/* Submit-for-approval dialog (parallel levels — Slice 3e-2) */}
      <Dialog open={approvalOpen} onOpenChange={(open) => { if (!approvalLoading) { setApprovalOpen(open); if (!open) { setApprovalLevels([defaultLevel()]); setApprovalError(null) } } }} widthClassName="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckSquare className="h-5 w-5" /> {t("submitForApprovalTitle")}
          </DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t("submitForApprovalDesc")}
            </p>

            {approvalLevels.map((lvl, lvlIdx) => (
              <div key={lvlIdx} className="rounded-md border p-3 space-y-3">
                {/* Level header row: label + SLA + remove button */}
                <div className="flex items-start gap-2">
                  <div className="flex-1 space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      {t("approvalStageLabel", { num: lvlIdx + 1 })}
                    </Label>
                    <Input
                      value={lvl.label}
                      onChange={(e) => updateLevel(lvlIdx, "label", e.target.value)}
                      placeholder={t("approvalStagePlaceholder")}
                      className="h-8 text-sm"
                    />
                  </div>
                  <div className="w-20 shrink-0 space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      {t("approvalStageSlaHours")}
                    </Label>
                    <Input
                      type="number"
                      min={1}
                      value={lvl.slaHours}
                      onChange={(e) => updateLevel(lvlIdx, "slaHours", e.target.value)}
                      placeholder={t("approvalStageSlaPlaceholder")}
                      className="h-8 text-sm"
                    />
                  </div>
                  {approvalLevels.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="mt-5 h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() => removeLevel(lvlIdx)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>

                {/* Mode selector + quorum input */}
                <div className="flex items-center gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t("approvalModeLabel")}</Label>
                    <select
                      value={lvl.mode}
                      onChange={(e) => updateLevel(lvlIdx, "mode", e.target.value as "all" | "any" | "quorum")}
                      className="h-8 rounded border border-input bg-card px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
                    >
                      <option value="all">{t("approvalModeAllOption")}</option>
                      <option value="any">{t("approvalModeAnyOption")}</option>
                      <option value="quorum">{t("approvalModeQuorumOption")}</option>
                    </select>
                  </div>
                  {lvl.mode === "quorum" && (
                    <div className="w-24 space-y-1">
                      <Label className="text-xs text-muted-foreground">
                        {t("approvalQuorumLabel", { max: lvl.approvers.length })}
                      </Label>
                      <Input
                        type="number"
                        min={1}
                        max={lvl.approvers.length}
                        value={lvl.quorum}
                        onChange={(e) => updateLevel(lvlIdx, "quorum", e.target.value)}
                        placeholder={`1–${lvl.approvers.length}`}
                        className="h-8 text-sm"
                      />
                    </div>
                  )}
                </div>

                {/* Approver rows */}
                <div className="space-y-1.5 pl-2 border-l-2 border-border/30">
                  {lvl.approvers.map((approver, apprIdx) => (
                    <div key={apprIdx} className="flex items-center gap-2">
                      <div className="flex-1 space-y-0.5">
                        <Label htmlFor={`approval-role-${lvlIdx}-${apprIdx}`} className="text-[10px] text-muted-foreground">
                          {t("approvalStageRole")}
                        </Label>
                        <ApproverRoleSelect
                          id={`approval-role-${lvlIdx}-${apprIdx}`}
                          value={approver.assigneeRole}
                          onChange={(role) => updateApprover(lvlIdx, apprIdx, role)}
                        />
                      </div>
                      {lvl.approvers.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="mt-4 h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                          onClick={() => removeApprover(lvlIdx, apprIdx)}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  ))}
                  {lvl.approvers.length < 8 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-xs text-muted-foreground h-7 px-2"
                      onClick={() => addApprover(lvlIdx)}
                    >
                      <Plus className="h-3 w-3 mr-1" /> {t("approvalAddApprover")}
                    </Button>
                  )}
                </div>
              </div>
            ))}

            {approvalLevels.length < 5 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-xs text-muted-foreground"
                onClick={addLevel}
              >
                <Plus className="h-3 w-3 mr-1" /> {t("addStage")}
              </Button>
            )}

            {approvalError && (
              <p className="text-sm text-destructive">{approvalError}</p>
            )}
          </div>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => { setApprovalOpen(false); setApprovalLevels([defaultLevel()]); setApprovalError(null) }} disabled={approvalLoading}>
            {tc("cancel")}
          </Button>
          <Button onClick={handleSubmitForApproval} disabled={approvalLoading}>
            {approvalLoading ? t("approvalSubmitting") : t("submitForApprovalTitle")}
          </Button>
        </DialogFooter>
      </Dialog>

      <DeleteConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onConfirm={handleDelete}
        title={t("deleteContract")}
        itemName={contract.title}
      />

      {/* ── Version History ──────────────────────────────────────── */}
      <ContractSimpleSection
        simple={simple}
        id="simple-text"
        order={6}
        title={ts("secText")}
        label={ts("tabText")}
        hint={ts("hintSecText")}
        summary={versions.length > 0 ? ts("sumText", { version: versions[0].versionNo }) : versionsRead ? ts("sumTextNone") : null}
        badge={versions.length > 0 ? { text: `v${versions[0].versionNo}` } : null}
        actions={
          <>
            {canWriteContracts && ["draft", "pending_approval", "approved", "active", "renewing"].includes(contract.status) && (
              <Button variant="outline" size="sm" onClick={() => router.push(`/contracts/${contract.id}/editor`)}>
                <PenLine className="h-4 w-4 mr-1.5" /> {t("openEditor")}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setDocOpen(true)}>
              <FileText className="h-4 w-4 mr-1.5" /> {t("viewDocument")}
            </Button>
          </>
        }
      >
      <Card>
        {!simple && (
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-muted-foreground" />
              {t("versionsTitle")}
            </CardTitle>
          </CardHeader>
        )}
        <CardContent className="space-y-4">
          {versionsLoading ? (
            <div className="animate-pulse h-8 bg-muted rounded" />
          ) : versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("versionsEmpty")}</p>
          ) : (
            <>
              {/* Version list */}
              <div className="divide-y text-sm">
                {versions.map((v) => (
                  <div key={v.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="font-mono font-semibold text-xs w-8">v{v.versionNo}</span>
                    <Badge variant="secondary" className="text-xs capitalize">
                      {sourceLabel(v.source)}
                    </Badge>
                    {v.isCanonicalSigned && (
                      <Badge variant="default" className="text-xs">
                        {t("versionsSigned")}
                      </Badge>
                    )}
                    <span className="text-muted-foreground text-xs">
                      {formatDate(v.createdAt)}
                    </span>
                    {/* the text's fingerprint is for someone checking a signature — not for the simple card */}
                    {!simple && (
                      <span className="font-mono text-xs text-muted-foreground" title={v.contentHash} data-testid="version-hash">
                        {v.contentHash.slice(0, 12)}
                      </span>
                    )}
                    {v.note && (
                      <span className="text-xs text-muted-foreground truncate max-w-[200px]" title={v.note}>
                        {v.note}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {/* Compare controls — only meaningful when there are ≥2 versions */}
              {versions.length >= 2 && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t">
                  <span className="text-xs text-muted-foreground">{t("versionsFrom")}</span>
                  <select
                    value={diffFrom}
                    onChange={(e) => setDiffFrom(e.target.value)}
                    className="h-8 rounded border border-input bg-card px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="">{t("versionsSelectFrom")}</option>
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        v{v.versionNo} — {sourceLabel(v.source)}
                      </option>
                    ))}
                  </select>

                  <span className="text-xs text-muted-foreground">{t("versionsTo")}</span>
                  <select
                    value={diffTo}
                    onChange={(e) => setDiffTo(e.target.value)}
                    className="h-8 rounded border border-input bg-card px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="">{t("versionsSelectTo")}</option>
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        v{v.versionNo} — {sourceLabel(v.source)}
                      </option>
                    ))}
                  </select>

                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs"
                    disabled={!diffFrom || !diffTo || diffFrom === diffTo}
                    onClick={handleCompare}
                  >
                    {t("versionsCompare")}
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
      </ContractSimpleSection>

      {/* ── Files and history (src/components/contracts/contract-files-history.tsx) ── */}
      <ContractSimpleSection
        simple={simple}
        id="simple-files"
        order={6}
        title={tf("sectionTitle")}
        hint={tf("sectionHint")}
        summary={fileCount === null ? null : fileCount > 0 ? tf("sumCount", { count: fileCount }) : tf("sumNone")}
        badge={fileCount ? { text: String(fileCount) } : null}
      >
        {simple ? (
          <ContractFiles key={`files-${lettersSent}`} contractId={contract.id} canWrite={canWriteContracts} canDelete={canDeleteContracts} onCount={setFileCount} />
        ) : (
          <Card>
            <CardHeader><CardTitle className="text-base">{tf("sectionTitle")}</CardTitle></CardHeader>
            <CardContent><ContractFiles key={`files-${lettersSent}`} contractId={contract.id} canWrite={canWriteContracts} canDelete={canDeleteContracts} onCount={setFileCount} /></CardContent>
          </Card>
        )}
      </ContractSimpleSection>

      {/* ── AI Redline (Slice 6d) ─────────────────────────────────── */}
      {!simple && versions.length >= 2 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-muted-foreground" />
              {t("aiRedlineTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Version selectors + generate button */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">{t("versionsFrom")}</span>
              <select
                value={redlineFrom}
                onChange={(e) => setRedlineFrom(e.target.value)}
                className="h-8 rounded border border-input bg-card px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
              >
                <option value="">{t("versionsSelectFrom")}</option>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.versionNo} — {sourceLabel(v.source)}
                  </option>
                ))}
              </select>

              <span className="text-xs text-muted-foreground">{t("versionsTo")}</span>
              <select
                value={redlineTo}
                onChange={(e) => setRedlineTo(e.target.value)}
                className="h-8 rounded border border-input bg-card px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
              >
                <option value="">{t("versionsSelectTo")}</option>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.versionNo} — {sourceLabel(v.source)}
                  </option>
                ))}
              </select>

              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                disabled={aiRedlining || !redlineFrom || !redlineTo || redlineFrom === redlineTo}
                onClick={handleAiRedline}
              >
                <Sparkles className="h-3 w-3 mr-1" />
                {aiRedlining ? t("aiRedlineGenerating") : t("aiRedlineGenerate")}
              </Button>
            </div>

            {aiRedlineError && (
              <p className="text-sm text-destructive">{aiRedlineError}</p>
            )}

            {/* Results */}
            {aiRedline && aiRedline.status === "completed" && (
              <div className="space-y-3">
                {/* Overall assessment */}
                {aiRedline.overallAssessment && (
                  <div className="rounded-lg bg-muted/50 border p-3 text-sm text-muted-foreground">
                    {aiRedline.overallAssessment}
                  </div>
                )}

                {/* Delta list */}
                {aiRedline.deltas.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("aiRedlineNoDifferences")}</p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      {t("aiRedlineDeltasTitle")} ({aiRedline.deltas.length})
                    </p>
                    {aiRedline.deltas.map((delta, idx) => {
                      const changeColors = {
                        added:    "bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800",
                        removed:  "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800",
                        modified: "bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800",
                      } as const
                      const changeBadgeColors = {
                        added:    "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300",
                        removed:  "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300",
                        modified: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-300",
                      } as const
                      const severityBadgeColors = {
                        low:    "bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300",
                        medium: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300",
                        high:   "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300",
                      } as const
                      return (
                        <div
                          key={idx}
                          className={`rounded-lg border p-3 space-y-1 text-sm ${changeColors[delta.changeType] ?? ""}`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded uppercase tracking-wide ${changeBadgeColors[delta.changeType] ?? ""}`}>
                              {t(`aiRedlineChangeType_${delta.changeType}`)}
                            </span>
                            <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded uppercase tracking-wide ${severityBadgeColors[delta.severity] ?? ""}`}>
                              {t(`aiRedlineSeverity_${delta.severity}`)}
                            </span>
                            <span className="font-medium text-foreground">{delta.clauseTitle}</span>
                          </div>
                          <p className="text-xs text-muted-foreground leading-relaxed">{delta.summary}</p>
                        </div>
                      )
                    })}
                  </div>
                )}

                <p className="text-xs text-muted-foreground">
                  {t("aiRedlineModel")}: {aiRedline.model}
                  {aiRedline.costUsd ? ` · $${parseFloat(aiRedline.costUsd).toFixed(4)}` : ""}
                  {" · "}{formatMoment(aiRedline.createdAt)}
                </p>
              </div>
            )}

            {aiRedline && aiRedline.status === "failed" && (
              <p className="text-sm text-destructive">{t("aiRedlineError")}</p>
            )}

            {!aiRedline && !aiRedlining && (
              <p className="text-sm text-muted-foreground">{t("aiRedlineEmpty")}</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* ── E-Signature Section ──────────────────────────────────── */}
      <ContractSimpleSection
        simple={simple}
        id="simple-sign"
        order={4}
        title={ts("secSign")}
        hint={ts("hintSecSign")}
        summary={signSummaryText}
        badge={signTabBadge}
        actions={signActions}
        defaultOpen={simpleStage === "signing"}
      >
      <Card>
        {/* In the simple view the tab is the title and its buttons stand beside it. */}
        {!simple && (
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base flex items-center gap-2">
              <PenLine className="h-4 w-4 text-muted-foreground" />
              {t("esignTitle")}
            </CardTitle>
            {/* Wraps: three buttons in one row ran ~100 px past a phone's right edge. */}
            {signActions}
          </div>
        </CardHeader>
        )}
        <CardContent className="space-y-3">
          {contract.paperSignature && (
            <ContractPaperSignatureRow info={contract.paperSignature as PaperSignatureInfo} />
          )}
          {signatureWaitKey && (
            <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground" data-testid="esign-wait">{t(signatureWaitKey as never)}</p>
          )}
          {envelopesLoading ? (
            <div className="animate-pulse h-8 bg-muted rounded" />
          ) : envelopes.length === 0 ? (
            contract.paperSignature ? null : <p className="text-sm text-muted-foreground">{t("esignEmpty")}</p>
          ) : (
            <div className="space-y-3">
              {envelopes.map((env) => (
                <div
                  key={env.id}
                  className="border rounded-lg p-3 space-y-2 text-sm"
                >
                  {/* Envelope header row */}
                  <div className="flex flex-wrap items-start gap-2">
                    <Badge variant={envelopeStatusBadge(env.status)} className="text-xs capitalize shrink-0">
                      {envelopeStatusLabel(env.status)}
                    </Badge>
                    {env.provider === "docusign" && <Badge variant="outline" className="shrink-0 text-xs">DocuSign</Badge>}
                    <span className="font-medium flex-1 min-w-0 break-words">{env.subject}</span>
                  </div>
                  {/* Dates */}
                  <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                    {env.sentAt && (
                      <span>{t("esignSentAt")}: {formatMoment(env.sentAt)}</span>
                    )}
                    {env.completedAt && (
                      <span>{t("esignCompletedAt")}: {formatMoment(env.completedAt)}</span>
                    )}
                    {env.expiresAt && !env.completedAt && (
                      <span>{t("esignExpiresAt")}: {formatDate(env.expiresAt)}</span>
                    )}
                  </div>
                  {docuSignProblemKey(env.external?.problem) && (
                    <p className="text-xs text-destructive" data-testid={`docusign-problem-${env.id}`}>{t(docuSignProblemKey(env.external?.problem) as never)}</p>
                  )}
                  {/* Signers: where each stands, how each was reached, and what to do about one who has not signed */}
                  {env.signers.length > 0 && (
                    <div className="divide-y divide-border/50 pl-1 border-l-2 border-border/30 ml-1">
                      {env.signers.map((signer) => (
                        <SignerLine
                          key={signer.id}
                          signer={signer}
                          statusLabel={signerStatusLabel(signer.status)}
                          statusClassName={signerStatusClass(signer.status)}
                          actionsUrl={
                            canWriteContracts && (env.status === "sent" || env.status === "in_progress")
                              ? `/api/v1/contracts/${params.id}/esign/${env.id}/signers`
                              : null
                          }
                          viaDocuSign={env.provider === "docusign"}
                          onChanged={fetchEnvelopes}
                        />
                      ))}
                    </div>
                  )}
                  {/* Signature sheet — the same facts as the last page of the signed PDF */}
                  {env.status === "completed" && env.signedVersion && (
                    <EsignSignatureSheet
                      envelope={env}
                      signedVersion={env.signedVersion}
                      pdfUrl={contractPdfUrl(String(params.id), locale, env.id)}
                      docuSign={env.provider === "docusign" ? { fileReady: Boolean(env.external?.fileReady) } : null}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      </ContractSimpleSection>

      {/* ── Send for Signature Dialog ─────────────────────────────── */}
      <Dialog open={esignDialogOpen} onOpenChange={(open) => { if (!esignLoading) setEsignDialogOpen(open) }} widthClassName="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PenLine className="h-5 w-5" /> {t("esignSendDialogTitle")}
          </DialogTitle>
          {contract && (
            <p className="text-sm text-muted-foreground break-words">
              {/* What the signer will read as the document's name; the company only when the title does not already say it. */}
              {[
                String(contract.title).includes(contract.contractNumber) ? contract.title : `${contract.title} № ${contract.contractNumber}`,
                contract.company?.name && !String(contract.title).includes(contract.company.name) ? contract.company.name : null,
              ].filter(Boolean).join(" · ")}
            </p>
          )}
        </DialogHeader>
        <DialogContent>
          <div className="space-y-4" data-testid="esign-send-form">
            {docuSignOn && (
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("esignVia")} data-testid="esign-via">
                {(["native", "docusign"] as const).map((via) => (
                  <button
                    key={via}
                    type="button"
                    role="radio"
                    aria-checked={esignVia === via}
                    onClick={() => { setEsignVia(via); setEsignError(null) }}
                    className={`rounded-lg border p-3 text-left ${esignVia === via ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
                  >
                    <span className="block text-sm font-medium">{t(via === "docusign" ? "esignViaDocuSign" : "esignViaNative")}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{t(via === "docusign" ? "esignViaDocuSignHint" : "esignViaNativeHint")}</span>
                  </button>
                ))}
              </div>
            )}
            <SignerDraftFields rows={esignSigners} onChange={setEsignSigners} idPrefix="esign-signer" withRole />

            <p className="rounded-lg bg-primary/5 p-3 text-sm">{t(docuSignOn && esignVia === "docusign" ? "esignSendExplainDocuSign" : "esignSendExplain")}</p>
            {!(docuSignOn && esignVia === "docusign") && esignSigners.some((s) => !s.phone.trim()) && (
              <p className="text-xs text-muted-foreground">{t("esignNoPhoneNote")}</p>
            )}

            {esignMessageOpen ? (
              <div className="space-y-1">
                <Label htmlFor="esign-message" className="text-xs">{t("esignMessageLabel")}</Label>
                <Textarea
                  id="esign-message"
                  value={esignMessage}
                  onChange={(e) => setEsignMessage(e.target.value)}
                  placeholder={t("esignMessagePlaceholder")}
                  rows={3}
                  className="text-sm resize-none"
                />
              </div>
            ) : (
              <Button type="button" variant="ghost" size="sm" className="text-xs text-muted-foreground" onClick={() => setEsignMessageOpen(true)}>
                <Plus className="h-3 w-3 mr-1" /> {t("esignAddMessage")}
              </Button>
            )}

            {esignError && (
              <p className="text-sm text-destructive" data-testid="esign-send-error">{esignError}</p>
            )}
          </div>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setEsignDialogOpen(false)} disabled={esignLoading}>
            {tc("cancel")}
          </Button>
          <Button onClick={handleSendForSignature} disabled={esignLoading} data-testid="esign-send-submit">
            {esignLoading ? t("esignSending") : t("esignSendForSignature")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* ── «Sent»: who was sent what (shown after a successful send) ─ */}
      <Dialog open={esignLinksDialogOpen} onOpenChange={setEsignLinksDialogOpen} widthClassName="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Check className="h-5 w-5 text-green-600" /> {t("esignSentTitle")}
          </DialogTitle>
          {esignSent.expiresAt && (
            <p className="text-sm text-muted-foreground">
              {t("esignSentUntil", { date: cardDay(esignSent.expiresAt) ?? "" })}
            </p>
          )}
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3" data-testid="esign-sent">
            <SignersSentList signers={esignSent.signers} links={esignLinks} />
            <p className="text-xs text-muted-foreground">{t("esignSentReminders")}</p>
          </div>
        </DialogContent>
        <DialogFooter>
          <Button onClick={() => setEsignLinksDialogOpen(false)} data-testid="esign-sent-done">
            {t("esignDone")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* ── Deviations Section (Slice 4c) ────────────────────────── */}
      {!simple && (() => {
        const criticalCount = deviations.filter(d => d.severity === "critical" && d.status === "flagged").length
        const warningCount  = deviations.filter(d => d.severity === "warning"  && d.status === "flagged").length
        const infoCount     = deviations.filter(d => d.severity === "info"     && d.status === "flagged").length
        const openCount     = criticalCount + warningCount + infoCount

        const typeLabel = (dt: string) => {
          const map: Record<string, string> = {
            high_risk:    t("deviationsTypeLabelHighRisk"),
            fallback:     t("deviationsTypeLabelFallback"),
            retired:      t("deviationsTypeLabelRetired"),
            non_standard: t("deviationsTypeLabelNonStandard"),
          }
          return map[dt] ?? dt
        }
        const severityLabel = (s: string) => {
          const map: Record<string, string> = {
            critical: t("deviationsSeverityCritical"),
            warning:  t("deviationsSeverityWarning"),
            info:     t("deviationsSeverityInfo"),
          }
          return map[s] ?? s
        }
        const statusLabel = (s: string) => {
          const map: Record<string, string> = {
            flagged:      t("deviationsStatusFlagged"),
            acknowledged: t("deviationsStatusAcknowledged"),
            waived:       t("deviationsStatusWaived"),
          }
          return map[s] ?? s
        }
        const severityVariant = (s: string): "destructive" | "default" | "secondary" => {
          if (s === "critical") return "destructive"
          if (s === "warning")  return "default"
          return "secondary"
        }

        return (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-muted-foreground" />
                  {t("deviationsSectionTitle")}
                  {openCount > 0 && (
                    <span className="text-xs font-normal text-destructive">
                      ({[
                        criticalCount > 0 ? `${severityLabel("critical")}: ${criticalCount}` : null,
                        warningCount > 0 ? `${severityLabel("warning")}: ${warningCount}` : null,
                        infoCount > 0 ? `${severityLabel("info")}: ${infoCount}` : null,
                      ].filter(Boolean).join(", ")})
                    </span>
                  )}
                </CardTitle>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0 text-muted-foreground"
                    onClick={fetchDeviations}
                    disabled={deviationsLoading}
                    title={t("esignRefresh")}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${deviationsLoading ? "animate-spin" : ""}`} />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={handleRescan}
                    disabled={deviationsRescanning}
                  >
                    <RefreshCw className={`h-3 w-3 mr-1 ${deviationsRescanning ? "animate-spin" : ""}`} />
                    {deviationsRescanning ? t("deviationsRescanning") : t("deviationsRescan")}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {deviationsLoading ? (
                <div className="animate-pulse h-8 bg-muted rounded" />
              ) : deviations.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("deviationsEmpty")}</p>
              ) : (
                <div className="space-y-2">
                  {deviations.map((flag) => (
                    <div
                      key={flag.id}
                      className="border rounded-lg p-3 space-y-2 text-sm"
                    >
                      <div className="flex flex-wrap items-start gap-2">
                        <Badge variant={severityVariant(flag.severity)} className="text-[10px] shrink-0">
                          {severityLabel(flag.severity)}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px] shrink-0">
                          {typeLabel(flag.deviationType)}
                        </Badge>
                        <span className="font-medium flex-1 min-w-0 break-words">{flag.clauseTitle}</span>
                        <Badge
                          variant={flag.status === "flagged" ? "destructive" : "secondary"}
                          className="text-[10px] shrink-0"
                        >
                          {statusLabel(flag.status)}
                        </Badge>
                      </div>
                      {flag.waivedReason && (
                        <p className="text-xs text-muted-foreground pl-1">
                          {t("deviationsWaiveReasonLabel")}: {flag.waivedReason}
                        </p>
                      )}
                      {flag.status === "flagged" && (
                        <div className="flex gap-2 pt-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-xs"
                            onClick={() => handleDeviationAction(flag.id, "acknowledge")}
                          >
                            <Check className="h-3 w-3 mr-1" />
                            {t("deviationsAcknowledge")}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 text-xs text-amber-600 border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/20"
                            onClick={() => openWaiveDialog(flag.id)}
                          >
                            <AlertTriangle className="h-3 w-3 mr-1" />
                            {t("deviationsWaive")}
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )
      })()}

      {/* ── Revenue Recognition Panel (Slice 5b-2) — admin/manager only ── */}
      {!simple && isFinanceUser && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-muted-foreground" />
                {t("rrTitle")}
                {pos.length > 0 && (
                  <span className="text-xs font-normal text-muted-foreground">
                    ({pos.length})
                  </span>
                )}
              </CardTitle>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 p-0 text-muted-foreground"
                  onClick={fetchPos}
                  disabled={posLoading}
                  title={tc("refresh")}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${posLoading ? "animate-spin" : ""}`} />
                </Button>
                {pos.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={handleRrRecalculate}
                    disabled={posRecalcLoading}
                  >
                    <RefreshCw className={`h-3 w-3 mr-1 ${posRecalcLoading ? "animate-spin" : ""}`} />
                    {posRecalcLoading ? t("rrRecalculating") : t("rrRecalculate")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={openRrDialog}
                >
                  <Plus className="h-3 w-3 mr-1" />
                  {t("rrAddObligation")}
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {posError && (
              <p className="text-xs text-destructive">{posError}</p>
            )}
            {posLoading ? (
              <div className="py-4 flex justify-center">
                <RefreshCw className="h-4 w-4 animate-spin text-muted-foreground" />
              </div>
            ) : pos.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("rrEmpty")}</p>
            ) : (
              <div className="space-y-2">
                {pos.map((po: any) => {
                  const poStatusLabel: Record<string, string> = {
                    draft:       t("rrPoStatusDraft"),
                    scheduled:   t("rrPoStatusScheduled"),
                    in_progress: t("rrPoStatusInProgress"),
                    completed:   t("rrPoStatusCompleted"),
                    cancelled:   t("rrPoStatusCancelled"),
                  }
                  const methodLabel: Record<string, string> = {
                    point_in_time:           t("rrMethodPointInTime"),
                    over_time_straight_line: t("rrMethodStraightLine"),
                    milestone:               t("rrMethodMilestone"),
                    usage_based:             t("rrMethodUsageBased"),
                  }
                  const schedStatusLabel: Record<string, string> = {
                    scheduled:            t("rrSchedStatusScheduled"),
                    partially_recognized: t("rrSchedStatusPartial"),
                    recognized:           t("rrSchedStatusRecognized"),
                    cancelled:            t("rrSchedStatusCancelled"),
                  }
                  const isExpanded = expandedPoId === po.id
                  const schedData  = poSchedules[po.id]
                  const schedLoading = poSchedulesLoading[po.id]

                  return (
                    <div key={po.id} className="border rounded-md overflow-hidden">
                      {/* PO header row */}
                      <button
                        type="button"
                        className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-muted/50 transition-colors"
                        onClick={() => handlePoExpand(po.id)}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isExpanded
                            ? <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                            : <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                          }
                          <span className="text-sm font-medium truncate">{po.description}</span>
                          <Badge variant="secondary" className="text-xs flex-shrink-0">
                            {methodLabel[po.recognitionMethod] ?? po.recognitionMethod}
                          </Badge>
                          <Badge
                            variant={po.status === "completed" ? "default" : po.status === "cancelled" ? "destructive" : "secondary"}
                            className="text-xs flex-shrink-0"
                          >
                            {poStatusLabel[po.status] ?? po.status}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-3 flex-shrink-0 ml-2 text-xs text-muted-foreground">
                          {po.scheduleSummary && (
                            <>
                              <span>{t("rrPoAllocated")}: {po.allocatedAmount ?? "—"}</span>
                              <span>{po.scheduleSummary.lineCount} {t("rrPoSchedules")}</span>
                            </>
                          )}
                        </div>
                      </button>

                      {/* Expanded: schedule lines + entry log */}
                      {isExpanded && (
                        <div className="border-t px-3 pb-3 pt-2 space-y-3 bg-muted/20">
                          {schedLoading ? (
                            <div className="flex justify-center py-3">
                              <RefreshCw className="h-4 w-4 animate-spin text-muted-foreground" />
                            </div>
                          ) : schedData ? (
                            <>
                              {/* Schedule lines table */}
                              <div>
                                <p className="text-xs font-medium text-muted-foreground mb-1">{t("rrPoSchedules")}</p>
                                {schedData.schedules && schedData.schedules.length > 0 ? (
                                  <div className="overflow-auto">
                                    <table className="w-full text-xs border-collapse">
                                      <thead>
                                        <tr className="border-b text-muted-foreground">
                                          <th className="text-left py-1 pr-2">{t("rrScheduledLabel")}</th>
                                          <th className="text-right py-1 pr-2">{t("rrScheduledAmount")}</th>
                                          <th className="text-right py-1">{t("rrPoStatus")}</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {schedData.schedules.map((s: any) => (
                                          <tr key={s.id} className="border-b last:border-0">
                                            <td className="py-1 pr-2 text-muted-foreground">
                                              {s.label ?? (
                                                `${formatDate(s.periodStart)} – ${formatDate(s.periodEnd)}`
                                              )}
                                            </td>
                                            <td className="py-1 pr-2 text-right font-mono">
                                              {String(s.scheduledAmount)}
                                            </td>
                                            <td className="py-1 text-right">
                                              <Badge
                                                variant={s.status === "recognized" ? "default" : s.status === "cancelled" ? "destructive" : "secondary"}
                                                className="text-xs"
                                              >
                                                {schedStatusLabel[s.status] ?? s.status}
                                              </Badge>
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                ) : (
                                  <p className="text-xs text-muted-foreground">{t("rrPoNoSchedules")}</p>
                                )}
                              </div>

                              {/* Recognition entries log */}
                              <div>
                                <p className="text-xs font-medium text-muted-foreground mb-1">{t("rrPoEntries")}</p>
                                {schedData.schedules && schedData.schedules.some((s: any) => s.entries?.length > 0) ? (
                                  <div className="overflow-auto">
                                    <table className="w-full text-xs border-collapse">
                                      <thead>
                                        <tr className="border-b text-muted-foreground">
                                          <th className="text-left py-1 pr-2">{t("rrPostedAt")}</th>
                                          <th className="text-right py-1 pr-2">{t("rrRecognizedAmount")}</th>
                                          <th className="text-left py-1">{t("rrPostedBy")}</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {schedData.schedules.flatMap((s: any) =>
                                          (s.entries ?? []).map((e: any) => (
                                            <tr key={e.id} className="border-b last:border-0">
                                              <td className="py-1 pr-2 text-muted-foreground">
                                                {formatDate(e.postedAt)}
                                              </td>
                                              <td className="py-1 pr-2 text-right font-mono">
                                                {String(e.recognizedAmount)}
                                              </td>
                                              <td className="py-1 text-muted-foreground">
                                                {e.postedBy ?? "—"}
                                              </td>
                                            </tr>
                                          ))
                                        )}
                                      </tbody>
                                    </table>
                                  </div>
                                ) : (
                                  <p className="text-xs text-muted-foreground">{t("rrPoNoEntries")}</p>
                                )}
                              </div>
                            </>
                          ) : null}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ── AI Insights Panel (Slice 6a) ────────────────────────────── */}
      {!simple && (
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-muted-foreground" />
              {t("aiInsightsTitle")}
              {aiExtraction && aiExtraction.status === "completed" && (
                <span className="text-xs font-normal text-muted-foreground">
                  ({aiExtraction.extractedClauses.length} {t("aiInsightsClausesTitle").toLowerCase()},
                  {" "}{aiExtraction.extractedObligations.length} {t("aiInsightsObligationsTitle").toLowerCase()})
                </span>
              )}
            </CardTitle>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={handleAiExtract}
              disabled={aiExtracting}
            >
              <Sparkles className={`h-3 w-3 mr-1 ${aiExtracting ? "animate-pulse" : ""}`} />
              {aiExtracting ? t("aiInsightsExtracting") : t("aiInsightsExtract")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {aiExtractionError && (
            <p className="text-xs text-destructive">{aiExtractionError}</p>
          )}
          {!aiExtraction ? (
            <p className="text-sm text-muted-foreground">{t("aiInsightsEmpty")}</p>
          ) : aiExtraction.status === "failed" ? (
            <p className="text-sm text-destructive">{t("aiInsightsError")}</p>
          ) : (
            <>
              {/* Meta: model + timestamp + token info */}
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                <span>{t("aiInsightsModel")}: <span className="font-mono">{aiExtraction.model}</span></span>
                <span>{t("aiInsightsLastExtracted")}: {formatMoment(aiExtraction.createdAt)}</span>
                {aiExtraction.promptTokens != null && aiExtraction.completionTokens != null && (
                  <span>
                    {t("aiInsightsTokens", {
                      prompt: aiExtraction.promptTokens,
                      completion: aiExtraction.completionTokens,
                    })}
                  </span>
                )}
              </div>

              {/* Clauses */}
              {aiExtraction.extractedClauses.length > 0 && (
                <div>
                  <p className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wide">
                    {t("aiInsightsClausesTitle")}
                  </p>
                  <div className="space-y-2">
                    {aiExtraction.extractedClauses.map((clause, idx) => {
                      const riskVariant = (r: string): "destructive" | "default" | "secondary" =>
                        r === "high" ? "destructive" : r === "medium" ? "default" : "secondary"
                      const riskLabel = (r: string) => {
                        const map: Record<string, string> = {
                          low:     t("aiInsightsRiskLow"),
                          medium:  t("aiInsightsRiskMedium"),
                          high:    t("aiInsightsRiskHigh"),
                          unknown: t("aiInsightsRiskUnknown"),
                        }
                        return map[r] ?? r
                      }
                      return (
                        <div key={idx} className="border rounded-lg p-3 space-y-1 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium flex-1 min-w-0 break-words">{clause.title}</span>
                            <Badge variant="secondary" className="text-[10px] shrink-0 capitalize">
                              {categoryLabel(clause.category)}
                            </Badge>
                            <Badge variant={riskVariant(clause.inferredRiskLevel)} className="text-[10px] shrink-0">
                              {riskLabel(clause.inferredRiskLevel)}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground leading-relaxed line-clamp-3">
                            {clause.text}
                          </p>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Obligations */}
              {aiExtraction.extractedObligations.length > 0 && (
                <div>
                  <p className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wide">
                    {t("aiInsightsObligationsTitle")}
                  </p>
                  <div className="space-y-2">
                    {aiExtraction.extractedObligations.map((obl, idx) => (
                      <div key={idx} className="border rounded-lg p-3 space-y-1 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium flex-1 min-w-0 break-words">{obl.label}</span>
                          <Badge variant="secondary" className="text-[10px] shrink-0">{partyLabel(obl.party)}</Badge>
                        </div>
                        <div className="flex flex-wrap gap-4 text-xs text-muted-foreground mt-1">
                          {obl.dueDateText && (
                            <span><span className="font-medium text-foreground">{t("aiInsightsDue")}:</span> {obl.dueDateText}</span>
                          )}
                          {obl.condition && (
                            <span><span className="font-medium text-foreground">{t("aiInsightsCondition")}:</span> {obl.condition}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
      )}

      {/* ── Risk Score Panel (Slice 6b) ──────────────────────────────────── */}
      {!simple && (
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-muted-foreground" />
              {t("aiRiskScoreTitle")}
              {aiRiskScore && aiRiskScore.status === "completed" && (
                <Badge
                  variant={
                    aiRiskScore.overallRisk === "high"
                      ? "destructive"
                      : aiRiskScore.overallRisk === "medium"
                      ? "default"
                      : "secondary"
                  }
                  className="text-[10px] capitalize ml-1"
                >
                  {aiRiskScore.overallRisk === "high"
                    ? t("aiRiskScoreHigh")
                    : aiRiskScore.overallRisk === "medium"
                    ? t("aiRiskScoreMedium")
                    : t("aiRiskScoreLow")}
                </Badge>
              )}
            </CardTitle>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={handleAiScoreRisk}
              disabled={aiScoring || !aiExtraction || aiExtraction.status !== "completed"}
              title={!aiExtraction || aiExtraction.status !== "completed" ? t("aiRiskScoreNeedsExtraction") : undefined}
            >
              <ShieldAlert className={`h-3 w-3 mr-1 ${aiScoring ? "animate-pulse" : ""}`} />
              {aiScoring ? t("aiRiskScoreScoring") : t("aiRiskScoreScore")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {aiScoringError && (
            <p className="text-xs text-destructive">{aiScoringError}</p>
          )}
          {!aiRiskScore ? (
            <p className="text-sm text-muted-foreground">{t("aiRiskScoreEmpty")}</p>
          ) : aiRiskScore.status === "failed" ? (
            <p className="text-sm text-destructive">{t("aiRiskScoreError")}</p>
          ) : (
            <>
              {/* Meta row */}
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                <span>{t("aiInsightsModel")}: <span className="font-mono">{aiRiskScore.model}</span></span>
                <span>{t("aiInsightsLastExtracted")}: {formatMoment(aiRiskScore.createdAt)}</span>
                {aiRiskScore.deviationFlagsCreated != null && aiRiskScore.deviationFlagsCreated > 0 && (
                  <span className="text-amber-600 font-medium">
                    {t("aiRiskScoreFlagsCreated", { count: aiRiskScore.deviationFlagsCreated })}
                  </span>
                )}
                {aiRiskScore.promptTokens != null && aiRiskScore.completionTokens != null && (
                  <span>
                    {t("aiInsightsTokens", {
                      prompt: aiRiskScore.promptTokens,
                      completion: aiRiskScore.completionTokens,
                    })}
                  </span>
                )}
              </div>

              {/* Per-clause scores */}
              {aiRiskScore.clauseScores.length > 0 && (
                <div>
                  <p className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wide">
                    {t("aiRiskScoreClausesTitle")}
                  </p>
                  <div className="space-y-2">
                    {aiRiskScore.clauseScores.map((cs, idx) => {
                      const riskVariant = (r: string): "destructive" | "default" | "secondary" =>
                        r === "high_risk" ? "destructive" : r === "fallback" || r === "non_standard" ? "default" : "secondary"
                      const devTypeLabel = (d: string | null) => {
                        if (!d) return null
                        const map: Record<string, string> = {
                          high_risk:    t("deviationsTypeLabelHighRisk"),
                          fallback:     t("deviationsTypeLabelFallback"),
                          retired:      t("deviationsTypeLabelRetired"),
                          non_standard: t("deviationsTypeLabelNonStandard"),
                        }
                        return map[d] ?? d
                      }
                      return (
                        <div
                          key={idx}
                          className={`border rounded-lg p-3 space-y-1.5 text-sm ${
                            cs.deviationType === "high_risk" || cs.deviationType === "retired"
                              ? "border-destructive/40 bg-destructive/5"
                              : cs.deviationType === "fallback" || cs.deviationType === "non_standard"
                              ? "border-amber-300/40 bg-amber-50/30 dark:bg-amber-900/10"
                              : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium flex-1 min-w-0 break-words">{cs.clauseTitle}</span>
                            <Badge variant={riskVariant(cs.riskLevel)} className="text-[10px] shrink-0 capitalize">
                              {scoringRiskLabel(cs.riskLevel)}
                            </Badge>
                            {cs.deviationType && (
                              <Badge variant="outline" className="text-[10px] shrink-0">
                                {devTypeLabel(cs.deviationType)}
                              </Badge>
                            )}
                          </div>
                          {cs.rationale && (
                            <p className="text-xs text-muted-foreground leading-relaxed">
                              {cs.rationale}
                            </p>
                          )}
                          {cs.suggestedFallbackClauseId && (
                            <p className="text-xs text-blue-600 dark:text-blue-400">
                              {t("aiRiskScoreSuggestedFallback")}: <span className="font-mono">{cs.suggestedFallbackClauseId}</span>
                            </p>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Link to deviations panel */}
              {aiRiskScore.deviationFlagsCreated != null && aiRiskScore.deviationFlagsCreated > 0 && (
                <p className="text-xs text-muted-foreground">
                  {t("aiRiskScoreDeviationsHint")}
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>
      )}

      {/* ── Reindex for AI Search (Slice 6c) ─────────────────────────────── */}
      {!simple && isFinanceUser && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base flex items-center gap-2">
                <RefreshCw className="h-4 w-4 text-muted-foreground" />
                {t("reindexTitle")}
              </CardTitle>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={handleAiReindex}
                disabled={aiReindexing}
              >
                <RefreshCw className={`h-3 w-3 mr-1 ${aiReindexing ? "animate-spin" : ""}`} />
                {aiReindexing ? t("reindexing") : t("reindexBtn")}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{t("reindexDesc")}</p>
          </CardContent>
        </Card>
      )}

      {/* ── Add Obligation Dialog (Slice 5b-2) ──────────────────────────── */}
      <Dialog open={rrDialogOpen} onOpenChange={setRrDialogOpen} widthClassName="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("rrAddObligationTitle")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3">
            <div>
              <Label className="text-xs">{t("rrPoDescription")} *</Label>
              <Input
                className="mt-1 h-8 text-sm"
                value={rrDesc}
                onChange={(e) => setRrDesc(e.target.value)}
                placeholder={t("rrPoDescriptionPlaceholder")}
              />
            </div>
            <div>
              <Label className="text-xs">{t("rrPoMethod")}</Label>
              <select
                className="mt-1 w-full h-8 text-sm border rounded px-2 bg-background"
                value={rrMethod}
                onChange={(e) => setRrMethod(e.target.value as typeof rrMethod)}
              >
                <option value="point_in_time">{t("rrMethodPointInTime")}</option>
                <option value="over_time_straight_line">{t("rrMethodStraightLine")}</option>
                <option value="milestone">{t("rrMethodMilestone")}</option>
                <option value="usage_based">{t("rrMethodUsageBased")}</option>
              </select>
            </div>
            <div>
              <Label className="text-xs">{t("rrPoSsp")}</Label>
              <Input
                className="mt-1 h-8 text-sm"
                value={rrSsp}
                onChange={(e) => setRrSsp(e.target.value)}
                placeholder={t("rrPoSspPlaceholder")}
                type="text"
                inputMode="decimal"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">{t("rrPoPeriodStart")} *</Label>
                <Input
                  className="mt-1 h-8 text-sm"
                  type="date"
                  value={rrPeriodStart}
                  onChange={(e) => setRrPeriodStart(e.target.value)}
                />
              </div>
              <div>
                <Label className="text-xs">{t("rrPoPeriodEnd")} *</Label>
                <Input
                  className="mt-1 h-8 text-sm"
                  type="date"
                  value={rrPeriodEnd}
                  onChange={(e) => setRrPeriodEnd(e.target.value)}
                />
              </div>
            </div>
            {rrMethod === "milestone" && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <Label className="text-xs">{t("rrAddMilestonesLabel")}</Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 text-xs px-2"
                    onClick={() => setRrMilestones((s) => [...s, {label:"",weight:"1",dueAt:""}])}
                  >
                    <Plus className="h-3 w-3 mr-1" />
                    {t("rrAddMilestone")}
                  </Button>
                </div>
                <div className="space-y-2">
                  {rrMilestones.map((m, idx) => (
                    <div key={idx} className="flex gap-1 items-start">
                      <div className="flex-1">
                        <Input
                          className="h-7 text-xs"
                          placeholder={t("rrMilestoneLabel")}
                          value={m.label}
                          onChange={(e) => setRrMilestones((s) => s.map((x, i) => i === idx ? {...x, label: e.target.value} : x))}
                        />
                      </div>
                      <div className="w-16">
                        <Input
                          className="h-7 text-xs"
                          placeholder={t("rrMilestoneWeight")}
                          value={m.weight}
                          type="number"
                          min="1"
                          onChange={(e) => setRrMilestones((s) => s.map((x, i) => i === idx ? {...x, weight: e.target.value} : x))}
                        />
                      </div>
                      <div className="w-32">
                        <Input
                          className="h-7 text-xs"
                          type="date"
                          value={m.dueAt}
                          onChange={(e) => setRrMilestones((s) => s.map((x, i) => i === idx ? {...x, dueAt: e.target.value} : x))}
                        />
                      </div>
                      {rrMilestones.length > 1 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 text-destructive"
                          onClick={() => setRrMilestones((s) => s.filter((_, i) => i !== idx))}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground mt-1">{t("rrAddMilestonesHint")}</p>
              </div>
            )}
            {rrDialogError && (
              <p className="text-xs text-destructive">{rrDialogError}</p>
            )}
          </div>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => setRrDialogOpen(false)}>
            {t("rrCancel")}
          </Button>
          <Button size="sm" onClick={handleRrSave} disabled={rrSaving}>
            {rrSaving ? t("rrSaving") : t("rrSave")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* ── Waive Reason Dialog ───────────────────────────────────── */}
      <Dialog open={waiveOpen} onOpenChange={(open) => { if (!waiveLoading) setWaiveOpen(open) }} widthClassName="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            {t("deviationsWaiveDialogTitle")}
          </DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">{t("deviationsWaiveReasonLabel")}</Label>
              <Textarea
                value={waiveReason}
                onChange={(e) => setWaiveReason(e.target.value)}
                placeholder={t("deviationsWaiveReasonPlaceholder")}
                rows={3}
                className="text-sm resize-none"
              />
            </div>
          </div>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setWaiveOpen(false)} disabled={waiveLoading}>
            {tc("cancel")}
          </Button>
          <Button
            onClick={handleWaiveConfirm}
            disabled={waiveLoading}
          >
            {t("deviationsWaiveConfirm")}
          </Button>
        </DialogFooter>
      </Dialog>

      {simple && (
        <p className="text-sm text-muted-foreground" style={{ order: 9 }} data-testid="contract-simple-hidden-note">
          {ts("hiddenNote")}
        </p>
      )}

      {/* ── View Document Dialog ─────────────────────────────────── */}
      <Dialog open={docOpen} onOpenChange={setDocOpen} widthClassName="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5" /> {t("viewDocument")}
          </DialogTitle>
        </DialogHeader>
        <DialogContent>
          {contract?.renderedBody?.trim() ? (
            <div className="max-h-[65vh] overflow-auto rounded-md bg-muted/40 p-2 sm:p-4">
              <ContractTextSheet text={contract.renderedBody} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground py-4 text-center">
              {t("viewDocumentEmpty")}
            </p>
          )}
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={() => setDocOpen(false)}
          >
            {tc("cancel")}
          </Button>
          <Button
            onClick={() => window.open(contractPdfUrl(String(params.id), locale), "_blank")}
          >
            {t("versionsDownloadPdf")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* ── Amendment Dialog (Slice 4a) ──────────────────────────── */}
      <Dialog
        open={amendOpen}
        onOpenChange={(open) => {
          if (!amendLoading) {
            setAmendOpen(open)
            if (!open) setAmendError(null)
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FilePen className="h-5 w-5" /> {t("amendDialogTitle")}
          </DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{t("amendDialogDesc")}</p>

            {/* Optional: update title */}
            <div className="space-y-1">
              <Label className="text-xs">{t("amendTitleLabel")}</Label>
              <Input
                value={amendTitle}
                onChange={(e) => setAmendTitle(e.target.value)}
                placeholder={contract?.title ?? ""}
                className="h-8 text-sm"
              />
            </div>

            {/* Amended document body */}
            <div className="space-y-1">
              <Label className="text-xs">{t("amendBodyLabel")} *</Label>
              <Textarea
                value={amendBody}
                onChange={(e) => setAmendBody(e.target.value)}
                placeholder={t("amendBodyPlaceholder")}
                rows={14}
                className="text-sm font-mono resize-y"
              />
            </div>

            {/* Change note */}
            <div className="space-y-1">
              <Label className="text-xs">{t("amendNoteLabel")}</Label>
              <Input
                value={amendNote}
                onChange={(e) => setAmendNote(e.target.value)}
                placeholder={t("amendNotePlaceholder")}
                className="h-8 text-sm"
              />
            </div>

            {amendError && (
              <p className="text-sm text-destructive">{amendError}</p>
            )}
          </div>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={() => { setAmendOpen(false); setAmendError(null) }}
            disabled={amendLoading}
          >
            {tc("cancel")}
          </Button>
          <Button onClick={handleAmend} disabled={amendLoading}>
            {amendLoading ? t("amendSaving") : t("amendSave")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* ── Diff Dialog ──────────────────────────────────────────── */}
      <Dialog open={diffOpen} onOpenChange={(open) => { setDiffOpen(open); if (!open) setDiffTooLarge(false) }} maxHeightClassName="max-h-[80vh]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <GitBranch className="h-4 w-4" />
            {(() => {
              const from = versions.find((v) => v.id === diffFrom)
              const to = versions.find((v) => v.id === diffTo)
              return from && to
                ? t("versionsDiffTitle", { from: from.versionNo, to: to.versionNo })
                : t("versionsTitle")
            })()}
          </DialogTitle>
        </DialogHeader>
        <DialogContent>
          {diffTooLarge ? (
            <div className="py-6 text-center space-y-2">
              <p className="text-sm font-medium text-muted-foreground">
                {t("versionsDiffTooLarge")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("versionsDiffTooLargeHint")}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => { window.open(contractPdfUrl(String(params.id), locale), "_blank") }}
              >
                {t("versionsDownloadPdf")}
              </Button>
            </div>
          ) : diffChunks.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">
              {t("versionsDiffEmpty")}
            </p>
          ) : (
            <pre className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-words">
              {diffChunks.map((chunk, idx) => {
                if (chunk.type === "removed") {
                  return (
                    <span key={idx} className="block bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400 px-2">
                      {"- "}{chunk.text}
                    </span>
                  )
                }
                if (chunk.type === "added") {
                  return (
                    <span key={idx} className="block bg-green-50 dark:bg-green-950/30 text-green-700 dark:text-green-400 px-2">
                      {"+ "}{chunk.text}
                    </span>
                  )
                }
                return (
                  <span key={idx} className="block text-muted-foreground px-2">
                    {"  "}{chunk.text}
                  </span>
                )
              })}
            </pre>
          )}
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setDiffOpen(false)}>
            {tc("cancel")}
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
    </ContractSimpleTabs>
  )
}

