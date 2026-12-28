"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { campaignRefusalText } from "@/lib/campaigns/send-refusal-text"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  ArrowLeft, Pencil, Trash2, Megaphone, Users, Mail, MousePointerClick,
  CheckCircle2, XCircle, AlertTriangle, Eye, BarChart3, Send, Loader2, Calendar
} from "lucide-react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ColorStatCard } from "@/components/color-stat-card"
import { WhatsAppCampaignDeliveries } from "@/components/whatsapp-campaign-deliveries"
import { WhatsAppSendCheck } from "@/components/campaigns/whatsapp-send-check"
import { WhatsAppCampaignPace, type CampaignPace } from "@/components/campaigns/whatsapp-campaign-pace"
import { CampaignForm } from "@/components/campaign-form"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import dynamic from "next/dynamic"
import { HelpButton } from "@/components/help/help-button"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { InfoHint } from "@/components/info-hint"
import { rateOf, recordedCount, type CampaignAnalyticsRecord } from "@/lib/campaigns/analytics"
import { campaignCost } from "@/lib/campaigns/roi"
import type { Edge, Node } from "@xyflow/react"

type CampaignFlowData = { nodes: Node[]; edges: Edge[] }

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function isCampaignFlowData(value: unknown): value is CampaignFlowData {
  return isObjectRecord(value) && Array.isArray(value.nodes) && Array.isArray(value.edges)
}

interface CampaignDetail {
  id: string
  name?: string | null
  description?: string | null
  status: string
  type: string
  subject?: string | null
  totalRecipients?: number | null
  totalSent?: number | null
  totalOpened?: number | null
  totalClicked?: number | null
  totalBounced?: number | null
  totalUnsubscribed?: number | null
  totalSpam?: number | null
  budget?: number | null
  actualCost?: number | null
  templateId?: string | null
  segmentId?: string | null
  recipientMode?: string | null
  recipientIds?: string[]
  recipientSource?: string | null
  scheduledAt?: string | null
  sentAt?: string | null
  createdAt: string
  flowData?: unknown
  isAbTest?: boolean
  abTestType?: string | null
  testPercentage?: number | null
  testDurationHours?: number | null
  winnerCriteria?: string | null
  whatsappDelivery?: Record<string, number>
  whatsappPace?: CampaignPace | null
  winnerSelectedAt?: string | null
}

interface CampaignVariantResult {
  id: string
  name: string
  subject?: string | null
  totalSent: number
  totalOpened: number
  totalClicked: number
  isWinner?: boolean
}

const CampaignFlowEditor = dynamic(
  () => import("@/components/campaign-flow-editor").then(m => m.CampaignFlowEditor),
  { ssr: false, loading: () => <div className="h-[600px] bg-muted/30 rounded-xl animate-pulse" /> }
)

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-muted text-foreground/70",
  scheduled: "bg-blue-100 text-blue-700",
  sending: "bg-amber-100 text-amber-700",
  sent: "bg-green-100 text-green-700",
  completed: "bg-green-100 text-green-700",
  paused: "bg-orange-100 text-orange-700",
  cancelled: "bg-red-100 text-red-700",
  failed: "bg-red-100 text-red-700",
  ab_testing: "bg-purple-100 text-purple-700",
}

export default function CampaignDetailPage() {
  const t = useTranslations("campaigns")
  const tc = useTranslations("common")
  const tab = useTranslations("abTest")
  const params = useParams()
  const router = useRouter()
  const { data: session } = useSession()
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null)
  const [variants, setVariants] = useState<CampaignVariantResult[]>([])
  const [loading, setLoading] = useState(true)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [checkOpen, setCheckOpen] = useState(false)
  const [composeSubject, setComposeSubject] = useState("")
  const [composeBody, setComposeBody] = useState("")
  const [composeSending, setComposeSending] = useState(false)
  const [composeSchedule, setComposeSchedule] = useState("")
  const orgId = session?.user?.organizationId

  const fetchCampaign = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/campaigns/${params.id}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json() as { success?: boolean; data?: CampaignDetail }
      if (json.success && json.data) {
        setCampaign(json.data)
        // Fetch variants if A/B test
        if (json.data.isAbTest) {
          fetch(`/api/v1/campaigns/${params.id}/variants`, {
            headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
          }).then(r => r.json()).then((vj: { success?: boolean; data?: CampaignVariantResult[] }) => {
            if (vj.success) setVariants(vj.data || [])
          }).catch(() => {})
        }
      }
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }, [params.id, orgId])

  useEffect(() => { if (params.id) void fetchCampaign() }, [params.id, fetchCampaign])
  useEffect(() => {
    if (campaign?.type !== "whatsapp" || !["sending", "sent", "failed", "paused"].includes(campaign.status)) return
    const timer = setInterval(() => { if (document.visibilityState === "visible") void fetchCampaign() }, 15_000)
    return () => clearInterval(timer)
  }, [campaign?.type, campaign?.status, fetchCampaign])

  const handleDelete = async () => {
    const res = await fetch(`/api/v1/campaigns/${params.id}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    if (!res.ok) throw new Error(tc("failedToSave"))
    router.push("/campaigns")
  }

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-8 w-48 bg-muted rounded" />
        <div className="grid grid-cols-4 gap-3">{[0,1,2,3].map(i => <div key={i} className="h-20 bg-muted rounded-xl" />)}</div>
      </div>
    )
  }

  if (!campaign) return <div className="text-center py-12 text-muted-foreground">{tc("noData")}</div>

  const totalSent = campaign.totalSent ?? 0
  const totalClicked = campaign.totalClicked ?? 0
  // Only what the campaign's records hold (src/lib/campaigns/analytics.ts):
  // opens, clicks, bounces and spam complaints are written for email alone,
  // so on SMS, WhatsApp and Telegram — and before anything is sent — they are
  // «—», not 0. Until 2026-09-21 an SMS campaign read «0%» opens here, and
  // «Sent» was sent minus a bounce count nothing wrote.
  const record: CampaignAnalyticsRecord = {
    id: campaign.id,
    name: campaign.name ?? "",
    type: campaign.type,
    status: campaign.status,
    totalRecipients: campaign.totalRecipients ?? 0,
    totalSent,
    totalOpened: campaign.totalOpened ?? 0,
    totalClicked,
    totalBounced: campaign.totalBounced ?? 0,
    totalSpam: campaign.totalSpam ?? 0,
    createdAt: campaign.createdAt,
  }
  const opened = recordedCount(record, "totalOpened")
  const clicked = recordedCount(record, "totalClicked")
  const bounced = recordedCount(record, "totalBounced")
  const spam = recordedCount(record, "totalSpam")
  // Email sends skip recipients who had already unsubscribed and count them;
  // no other channel writes the column.
  const unsubscribed = campaign.type === "email" && (totalSent > 0 || (campaign.totalUnsubscribed ?? 0) > 0)
    ? campaign.totalUnsubscribed ?? 0
    : null
  const percentOf = (counter: "totalOpened" | "totalClicked" | "totalBounced") => {
    const rate = rateOf([record], counter)
    return rate ? Math.round(rate.percent) : null
  }
  const openRate = percentOf("totalOpened")
  const clickRate = percentOf("totalClicked")
  const bounceRate = percentOf("totalBounced")
  const countText = (n: number | null) => (n === null ? "—" : n.toLocaleString())
  const percentText = (n: number | null) => (n === null ? "—" : `${n}%`)
  const engagementNotRecorded = totalSent > 0 && campaign.type !== "email"
  // What the campaign cost: its budget once it has gone out — the ROI
  // screen's rule (campaignCost, src/lib/campaigns/roi.ts). This block used to
  // read Campaign.actualCost, which nothing in the product writes, so every
  // live campaign showed a cost of 0 ₼ under three rows all labelled «Cost».
  const cost = campaignCost(campaign)
  const money = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} ₼`
  const moneyRows = [
    { key: "budget", label: t("budget"), value: money(campaign.budget || 0) },
    { key: "cost", label: tc("cost"), value: cost > 0 ? money(cost) : "—", hint: t("detailCostHint") },
    { key: "per-send", label: t("detailCostPerSend"), value: cost > 0 && totalSent > 0 ? money(Math.round((cost / totalSent) * 100) / 100) : "—" },
    // Clicks are recorded on e-mail alone; elsewhere there is nothing to divide by.
    { key: "per-click", label: t("detailCostPerClick"), value: cost > 0 && clicked ? money(Math.round((cost / clicked) * 100) / 100) : "—" },
  ]
  const typeLabels: Record<string, string> = {
    email: t("typeEmail"),
    sms: t("typeSms"),
    whatsapp: t("typeWhatsapp"),
    telegram: t("typeTelegram"),
  }
  const typeLabel = typeLabels[campaign.type] || campaign.type
  // Written in the wizard and not started: the wizard edits and sends it.
  const wizardDraft = campaign.type === "email"
    && (campaign.status === "draft" || campaign.status === "scheduled")
    && isObjectRecord(campaign.flowData) && campaign.flowData.wizard === true
  const sendConfirmText = `${t("confirmSend")}\n\n${tc("type")}: ${typeLabel}\n${t("recipients")}: ${campaign.totalRecipients ?? 0}${
    campaign.type === "telegram" ? `\n\n${t("liveSendProviderHint")}` : ""
  }`
  const formatSendResult = (data: { queued?: number; sent?: number; total?: number; skipped?: number; errors?: unknown[] } | undefined) => {
    if (typeof data?.queued === "number") return t("queuedRecipients", { count: data.queued })
    const sent = Number(data?.sent || 0)
    const total = Number(data?.total || 0)
    const skipped = Number(data?.skipped || 0)
    const message = skipped > 0
      ? t("sentToRecipientsWithSkipped", { count: sent, total, skipped })
      : t("sentToRecipients", { count: sent, total })
    const errors = Array.isArray(data?.errors) ? data.errors.filter((item): item is string => typeof item === "string" && Boolean(item)) : []
    return errors.length > 0 ? `${message}\n${errors.slice(0, 2).join("\n")}` : message
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => router.push("/campaigns")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Megaphone className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h1 className="text-xl font-bold truncate">{campaign.name}</h1>
              <div className="flex flex-wrap items-center gap-2">
                <Badge className={STATUS_STYLES[campaign.status] || ""}>{
                  campaign.status === "draft" ? t("statusDraft") :
                  campaign.status === "scheduled" ? t("statusScheduled") :
                  campaign.status === "sending" ? t("statusSending") :
                  campaign.status === "sent" ? t("statusSent") :
                  campaign.status === "ab_testing" ? tab("results") :
                  campaign.status === "cancelled" ? t("statusCancelled") :
                  campaign.status === "paused" ? t("statusPaused") :
                  campaign.status
                }</Badge>
                <Badge variant="outline" className="text-xs">{typeLabel}</Badge>
                <MadeThrough type="campaign" id={campaign.id} />
                <HelpButton slug="campaign-detail" variant="label" />
              </div>
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          {/* A draft written in the wizard goes back to the wizard: its check
              step is where it is sent, and its letter is edited there. */}
          {wizardDraft && (
            <Button size="sm" asChild>
              <Link href={`/campaigns/new?id=${campaign.id}`}><Pencil className="h-3.5 w-3.5 mr-1" /> {t("continueInWizard")}</Link>
            </Button>
          )}
          {!wizardDraft && (campaign.status === "draft" || campaign.status === "scheduled") && (
            <Button size="sm" onClick={async () => {
              if (campaign.type === "whatsapp") { setCheckOpen(true); return }
              if (!confirm(sendConfirmText)) return
              try {
                const res = await fetch(`/api/v1/campaigns/${campaign.id}/send`, {
                  method: "POST",
                  headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
                })
                const json = await res.json()
                if (json.success) {
                  alert(formatSendResult(json.data))
                  fetchCampaign()
                } else {
                  alert(campaignRefusalText(json, t, tc("errorGeneric")))
                }
              } catch { alert(tc("errorGeneric")) }
            }}>
              <Mail className="h-3.5 w-3.5 mr-1" /> {t("sendCampaign")}
            </Button>
          )}
          {!wizardDraft && (
            <Button variant="outline" size="sm" disabled={campaign.type === "whatsapp" && !["draft", "scheduled"].includes(campaign.status)} onClick={() => setEditOpen(true)}>
              <Pencil className="h-3.5 w-3.5 mr-1" /> {tc("edit")}
            </Button>
          )}
          <Button variant="outline" size="sm" className="text-red-500 hover:text-red-600" disabled={campaign.type === "whatsapp" && !["draft", "scheduled"].includes(campaign.status)} onClick={() => setDeleteOpen(true)}>
            <Trash2 className="h-3.5 w-3.5 mr-1" /> {tc("delete")}
          </Button>
        </div>
      </div>

      {campaign.type === "whatsapp" && campaign.whatsappDelivery && Object.keys(campaign.whatsappDelivery).length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">{t("whatsappDeliveryTitle")}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <WhatsAppCampaignPace campaignId={campaign.id} orgId={orgId ? String(orgId) : undefined} status={campaign.status} pace={campaign.whatsappPace} waiting={campaign.whatsappDelivery.pending || 0} onChanged={fetchCampaign} />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4" aria-live="polite">
              {(["pending", "sending", "accepted", "delivered", "read", "failed", "unknown", "skipped"] as const).map(status => (
                <div key={status}><div className="text-xs text-muted-foreground">{t(`delivery_${status}`)}</div><div className="text-xl font-semibold tabular-nums">{campaign.whatsappDelivery?.[status] || 0}</div></div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("whatsappDeliveryHint")}</p>
            {(campaign.whatsappDelivery.unknown || 0) > 0 && <p role="status" className="text-sm text-amber-700 dark:text-amber-400">{t("whatsappUnknownHint")}</p>}
            {["sending", "paused"].includes(campaign.status) && <Button variant="outline" disabled={composeSending} onClick={async () => {
              if (!confirm(t("cancelDispatchConfirm"))) return
              setComposeSending(true)
              try {
                const res = await fetch(`/api/v1/campaigns/${campaign.id}`, { method: "PUT", headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {}) }, body: JSON.stringify({ status: "cancelled" }) })
                if (!res.ok) throw new Error(tc("failedToSave"))
                await fetchCampaign()
              } catch { alert(tc("errorGeneric")) } finally { setComposeSending(false) }
            }}>{t("cancelPendingMessages")}</Button>}
            <WhatsAppCampaignDeliveries campaignId={campaign.id} orgId={orgId ? String(orgId) : undefined} />
          </CardContent>
        </Card>
      )}

      {/* Creatio-style KPI cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-green-500 text-white rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium opacity-80">{t("sent")}</span>
            <CheckCircle2 className="h-4 w-4 opacity-80" />
          </div>
          <span className="text-2xl font-bold" data-testid="campaign-kpi-sent">{totalSent.toLocaleString()}</span>
        </div>
        <div className="bg-amber-500 text-white rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium opacity-80 flex items-center gap-1">{t("detailBounces")} <InfoHint text={t("hintBounces")} size={12} className="[&_svg]:!text-white/80" /></span>
            <XCircle className="h-4 w-4 opacity-80" />
          </div>
          <span className="text-2xl font-bold" data-testid="campaign-kpi-bounces">{countText(bounced)}</span>
        </div>
        <div className="bg-orange-500 text-white rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium opacity-80 flex items-center gap-1">{t("detailUnsubscribes")} <InfoHint text={t("hintUnsubscribes")} size={12} className="[&_svg]:!text-white/80" /></span>
            <Users className="h-4 w-4 opacity-80" />
          </div>
          <span className="text-2xl font-bold" data-testid="campaign-kpi-unsubscribes">{countText(unsubscribed)}</span>
        </div>
        <div className="bg-red-500 text-white rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium opacity-80 flex items-center gap-1">{t("detailSpam")} <InfoHint text={t("hintSpam")} size={12} className="[&_svg]:!text-white/80" /></span>
            <AlertTriangle className="h-4 w-4 opacity-80" />
          </div>
          <span className="text-2xl font-bold" data-testid="campaign-kpi-spam">{countText(spam)}</span>
        </div>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <ColorStatCard label={t("opens")} value={countText(opened)} icon={<Eye className="h-4 w-4" />} hint={t("hintOpens")} />
        <ColorStatCard label={t("openRate")} value={percentText(openRate)} icon={<BarChart3 className="h-4 w-4" />} hint={t("hintOpenRate")} />
        <ColorStatCard label={t("clicks")} value={countText(clicked)} icon={<MousePointerClick className="h-4 w-4" />} hint={t("hintClicks")} />
        <ColorStatCard label={t("clickRate")} value={percentText(clickRate)} icon={<BarChart3 className="h-4 w-4" />} hint={t("hintClickRate")} />
      </div>
      {engagementNotRecorded && (
        <p className="text-xs text-muted-foreground -mt-3">{t("detailEngagementEmailOnly")}</p>
      )}

      <AdvisorRecordWidget entityType="campaign" entityId={campaign.id} orgId={orgId ? String(orgId) : undefined} title="Advisor risk" />

      {/* Tabs */}
      <Tabs defaultValue="results" className="space-y-4">
        <TabsList className="bg-muted/60 p-1 h-auto">
          {campaign.status === "draft" && !wizardDraft && <TabsTrigger value="compose" className="rounded-md text-sm"><Send className="h-3.5 w-3.5 mr-1" />{t("compose") || "Compose"}</TabsTrigger>}
          <TabsTrigger value="results" className="rounded-md text-sm">{tc("results", { count: totalSent })}</TabsTrigger>
          <TabsTrigger value="flow" className="rounded-md text-sm">{t("detailFlowTab")}</TabsTrigger>
          <TabsTrigger value="details" className="rounded-md text-sm">{tc("details")}</TabsTrigger>
          {campaign.isAbTest && <TabsTrigger value="ab-test" className="rounded-md text-sm">{tab("results")}</TabsTrigger>}
        </TabsList>

        {/* Compose & Send Tab */}
        {campaign.status === "draft" && !wizardDraft && (
          <TabsContent value="compose" className="space-y-4">
            <Card className="border-none shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("compose") || "Compose"}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Subject */}
                <div>
                  <label className="text-sm font-medium mb-1 block">{tc("subject")}</label>
                  <Input
                    value={composeSubject || campaign.subject || ""}
                    onChange={e => setComposeSubject(e.target.value)}
                    placeholder={t("subjectPlaceholder") || "Email subject line..."}
                  />
                </div>

                {/* Body / Template preview */}
                <div>
                  <label className="text-sm font-medium mb-1 block">{t("messageBody")}</label>
                  <Textarea
                    value={composeBody}
                    onChange={e => setComposeBody(e.target.value)}
                    rows={8}
                    placeholder={t("bodyPlaceholder") || "Paste HTML content or write plain text..."}
                    className="font-mono text-xs"
                  />
                  <p className="text-xs text-muted-foreground mt-1">{t("bodyHint") || "Use template variables: {{client_name}}, {{company}}"}</p>
                </div>

                {/* Recipients info */}
                <div className="p-3 bg-muted/50 rounded-lg flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm">{t("recipients")}: <strong>{campaign.totalRecipients ?? 0}</strong></span>
                    {campaign.segmentId && <Badge variant="outline" className="text-xs">{t("segment")}: {campaign.segmentId}</Badge>}
                    {campaign.recipientMode && <Badge variant="outline" className="text-xs">{campaign.recipientMode}</Badge>}
                  </div>
                </div>

                {/* Schedule or Send */}
                <div className="flex items-center gap-3 pt-2 border-t">
                  <div className="flex-1">
                    <label className="text-xs text-muted-foreground mb-1 block">{t("scheduleFor") || "Schedule for (optional)"}</label>
                    <Input
                      type="datetime-local"
                      value={composeSchedule}
                      onChange={e => setComposeSchedule(e.target.value)}
                    />
                  </div>
                  <div className="flex gap-2 pt-4">
                    {composeSchedule && (
                      <Button
                        variant="outline"
                        disabled={composeSending}
                        onClick={async () => {
                          setComposeSending(true)
                          try {
                            await fetch(`/api/v1/campaigns/${campaign.id}`, {
                              method: "PUT",
                              headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
                              body: JSON.stringify({
                                subject: composeSubject || campaign.subject,
                                htmlBody: composeBody || undefined,
                                scheduledAt: new Date(composeSchedule).toISOString(),
                                status: "scheduled",
                              }),
                            })
                            fetchCampaign()
                          } catch { /* ignore */ } finally { setComposeSending(false) }
                        }}
                      >
                        <Calendar className="h-3.5 w-3.5 mr-1" /> {t("schedule") || "Schedule"}
                      </Button>
                    )}
                    <Button
                      disabled={composeSending}
                      onClick={async () => {
                        const whatsapp = campaign.type === "whatsapp"
                        if (!whatsapp && !confirm(sendConfirmText)) return
                        setComposeSending(true)
                        try {
                          // Save subject/body first
                          if (composeSubject || composeBody) {
                            await fetch(`/api/v1/campaigns/${campaign.id}`, {
                              method: "PUT",
                              headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>) },
                              body: JSON.stringify({
                                subject: composeSubject || campaign.subject,
                                htmlBody: composeBody || undefined,
                              }),
                            })
                          }
                          // The check reads the text that has just been saved, and sends it.
                          if (whatsapp) { setCheckOpen(true); return }
                          // Send
                          const res = await fetch(`/api/v1/campaigns/${campaign.id}/send`, {
                            method: "POST",
                            headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
                          })
                          const json = await res.json()
                          if (json.success) {
                            alert(formatSendResult(json.data))
                            fetchCampaign()
                          } else {
                            alert(campaignRefusalText(json, t, tc("errorGeneric")))
                          }
                        } catch { alert(tc("errorGeneric")) } finally { setComposeSending(false) }
                      }}
                    >
                      {composeSending ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Send className="h-3.5 w-3.5 mr-1" />}
                      {t("sendNow")}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        <TabsContent value="results" className="space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <Card className="border-none shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle data-testid="campaign-delivery-rates" className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("detailDeliveryRates")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {[
                  { key: "open", label: tab("openRate"), pct: openRate, color: "bg-blue-500" },
                  { key: "click", label: tab("clickRate"), pct: clickRate, color: "bg-green-500" },
                  { key: "bounce", label: t("bounceRate") || "Bounce rate", pct: bounceRate, color: "bg-red-400" },
                ].map(r => (
                  <div key={r.key} data-testid={`campaign-rate-${r.key}`}>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="text-muted-foreground">{r.label}</span>
                      <span className="font-semibold">{percentText(r.pct)}</span>
                    </div>
                    <div className="h-2.5 bg-muted rounded-full overflow-hidden">
                      {r.pct !== null && (
                        <div className={`h-full ${r.color} rounded-full transition-all`} style={{ width: `${Math.min(Math.max(r.pct, 2), 100)}%` }} />
                      )}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border-none shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle data-testid="campaign-money" className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("detailMoney")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {moneyRows.map(f => (
                  <div key={f.key} className="flex justify-between text-sm" data-testid={`campaign-money-${f.key}`}>
                    <span className="text-muted-foreground flex items-center gap-1">{f.label}{f.hint && <InfoHint text={f.hint} size={12} />}</span>
                    <span className="font-medium tabular-nums">{f.value}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="flow">
          <CampaignFlowEditor
            flowData={isCampaignFlowData(campaign.flowData) ? campaign.flowData : null}
            readOnly={campaign.status === "sent" || campaign.status === "completed"}
            onSave={async (data) => {
              const existingFlowData = isObjectRecord(campaign.flowData) ? campaign.flowData : {}
              await fetch(`/api/v1/campaigns/${params.id}`, {
                method: "PUT",
                headers: {
                  "Content-Type": "application/json",
                  ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
                },
                body: JSON.stringify({ flowData: { ...existingFlowData, ...data } }),
              })
              fetchCampaign()
            }}
          />
        </TabsContent>

        <TabsContent value="details">
          <Card className="border-none shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("title")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {[
                { label: tc("subject"), value: campaign.subject || "—" },
                { label: tc("type"), value: typeLabel },
                { label: t("recipients"), value: (campaign.totalRecipients ?? 0).toLocaleString() },
                { label: t("sent"), value: totalSent.toLocaleString() },
                { label: tc("date"), value: campaign.scheduledAt ? new Date(campaign.scheduledAt).toLocaleString(undefined) : "—" },
                { label: t("sent"), value: campaign.sentAt ? new Date(campaign.sentAt).toLocaleString(undefined) : "—" },
                { label: tc("createdAt"), value: new Date(campaign.createdAt).toLocaleString(undefined) },
              ].map(d => (
                <div key={d.label} className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{d.label}</span>
                  <span className="font-medium">{d.value}</span>
                </div>
              ))}
              {campaign.description && (
                <div className="pt-2 border-t">
                  <p className="text-xs text-muted-foreground mb-1">{tc("description")}</p>
                  <p className="text-sm">{campaign.description}</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* A/B Test Results Tab */}
        {campaign.isAbTest && (
          <TabsContent value="ab-test" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{tab("results")}</CardTitle>
              </CardHeader>
              <CardContent>
                {variants.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-4">{tab("noVariants")}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50">
                        <tr>
                          <th className="text-left px-4 py-2 font-medium">{tab("variant")}</th>
                          <th className="text-left px-4 py-2 font-medium">{tab("subject")}</th>
                          <th className="text-right px-4 py-2 font-medium">{tab("sent")}</th>
                          <th className="text-right px-4 py-2 font-medium">{tab("opened")}</th>
                          <th className="text-right px-4 py-2 font-medium">{tab("openRate")}</th>
                          <th className="text-right px-4 py-2 font-medium">{tab("clicked")}</th>
                          <th className="text-right px-4 py-2 font-medium">{tab("ctr")}</th>
                          <th className="text-center px-4 py-2 font-medium">{tab("winner")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {variants.map((v) => {
                          const openRate = v.totalSent > 0 ? (v.totalOpened / v.totalSent * 100).toFixed(1) : "0.0"
                          const ctr = v.totalSent > 0 ? (v.totalClicked / v.totalSent * 100).toFixed(1) : "0.0"
                          return (
                            <tr key={v.id} className={`border-t ${v.isWinner ? "bg-green-50 dark:bg-green-900/10" : ""}`}>
                              <td className="px-4 py-3 font-medium">{v.name}</td>
                              <td className="px-4 py-3 text-muted-foreground max-w-[200px] truncate">{v.subject || campaign.subject || "—"}</td>
                              <td className="px-4 py-3 text-right">{v.totalSent}</td>
                              <td className="px-4 py-3 text-right">{v.totalOpened}</td>
                              <td className="px-4 py-3 text-right font-medium">{openRate}%</td>
                              <td className="px-4 py-3 text-right">{v.totalClicked}</td>
                              <td className="px-4 py-3 text-right font-medium">{ctr}%</td>
                              <td className="px-4 py-3 text-center">
                                {v.isWinner && <Badge className="bg-green-100 text-green-700">{tab("winner")}</Badge>}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {/* Visual bar chart comparison */}
                {variants.length >= 2 && (
                  <div className="mt-4 space-y-3">
                    <h4 className="text-xs font-semibold text-muted-foreground uppercase">{tab("performanceComparison")}</h4>
                    {variants.map((v) => {
                      const openRate = v.totalSent > 0 ? (v.totalOpened / v.totalSent * 100) : 0
                      const ctr = v.totalSent > 0 ? (v.totalClicked / v.totalSent * 100) : 0
                      return (
                        <div key={v.id} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium">{v.name} {v.isWinner && "★"}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-muted-foreground w-14">Open</span>
                            <div className="flex-1 h-4 bg-muted rounded-full overflow-hidden">
                              <div className="h-full bg-blue-500 rounded-full transition-all" style={{ width: `${Math.min(100, openRate)}%` }} />
                            </div>
                            <span className="text-xs font-mono w-12 text-right">{openRate.toFixed(1)}%</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-muted-foreground w-14">CTR</span>
                            <div className="flex-1 h-4 bg-muted rounded-full overflow-hidden">
                              <div className="h-full bg-green-500 rounded-full transition-all" style={{ width: `${Math.min(100, ctr)}%` }} />
                            </div>
                            <span className="text-xs font-mono w-12 text-right">{ctr.toFixed(1)}%</span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
                {campaign.winnerSelectedAt && (
                  <p className="text-xs text-muted-foreground mt-3">
                    {tab("winnerSelected")}: {new Date(campaign.winnerSelectedAt).toLocaleString(undefined)}
                  </p>
                )}
                {campaign.status === "ab_testing" && !campaign.winnerSelectedAt && (
                  <p className="text-xs text-amber-600 mt-3">
                    {tab("testInProgress")} {campaign.testDurationHours || 4} {tab("hours")}.
                  </p>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>

      <CampaignForm
        open={editOpen} onOpenChange={setEditOpen} onSaved={fetchCampaign} orgId={orgId}
        initialData={{
          id: campaign.id, name: campaign.name || "", type: campaign.type || "email",
          status: campaign.status || "draft", subject: campaign.subject || "",
          totalRecipients: String(campaign.totalRecipients ?? 0), budget: String(campaign.budget ?? 0),
          // The whole instant: the date alone moved an edited campaign to midnight.
          scheduledAt: campaign.scheduledAt ?? "",
          recipientMode: campaign.recipientMode ?? undefined, segmentId: campaign.segmentId ?? undefined,
          recipientIds: campaign.recipientIds, recipientSource: campaign.recipientSource ?? undefined,
          flowData: campaign.flowData,
          isAbTest: campaign.isAbTest, abTestType: campaign.abTestType ?? undefined,
          testPercentage: campaign.testPercentage ?? undefined, testDurationHours: campaign.testDurationHours ?? undefined,
          winnerCriteria: campaign.winnerCriteria ?? undefined,
        }}
      />
      <WhatsAppSendCheck
        campaignId={checkOpen ? campaign.id : null}
        orgId={orgId ? String(orgId) : undefined}
        onClose={() => setCheckOpen(false)}
        onSent={() => { setCheckOpen(false); void fetchCampaign() }}
      />
      <DeleteConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={handleDelete} title={t("deleteCampaign")} itemName={campaign.name ?? undefined} />
    </div>
  )
}
