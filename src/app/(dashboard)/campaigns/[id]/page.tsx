"use client"

/**
 * The card of one campaign (2026-12-28), in the look of the task and quote cards: the dark band says how it stands and
 * what to do now, the blocks below — what is sent, to whom and what came of it. The parts — `components/campaigns/card`.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import dynamic from "next/dynamic"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, CopyPlus, Pencil, Trash2 } from "lucide-react"
import { toast } from "sonner"
import type { Edge, Node } from "@xyflow/react"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { CampaignForm } from "@/components/campaign-form"
import { MessageBlock, ResultsBlock, Row, VariantsBlock, type CampaignVariantResult } from "@/components/campaigns/card/campaign-blocks"
import { CampaignHero, type CampaignAsk } from "@/components/campaigns/card/campaign-hero"
import { bandActs, campaignGroup, campaignMessage, isPlanning, isRecord, isWizard, numText } from "@/components/campaigns/card/model"
import { useReach } from "@/components/campaigns/card/use-reach"
import { WhatsAppCampaignPace, type CampaignPace } from "@/components/campaigns/whatsapp-campaign-pace"
import { WhatsAppSendCheck } from "@/components/campaigns/whatsapp-send-check"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { MoreActions } from "@/components/record-actions/record-actions"
import { Block, useCardDays } from "@/components/tasks/card/kit"
import { Button } from "@/components/ui/button"
import { WhatsAppCampaignDeliveries } from "@/components/whatsapp-campaign-deliveries"
import { rateOf, recordedCount, type CampaignAnalyticsRecord } from "@/lib/campaigns/analytics"
import { campaignCost } from "@/lib/campaigns/roi"
import { campaignRefusalText } from "@/lib/campaigns/send-refusal-text"
import { checkPermission, type Role } from "@/lib/permissions"

type CampaignFlowData = { nodes: Node[]; edges: Edge[] }

function isCampaignFlowData(value: unknown): value is CampaignFlowData {
  return isRecord(value) && Array.isArray(value.nodes) && Array.isArray(value.edges)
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

const CampaignFlowEditor = dynamic(
  () => import("@/components/campaign-flow-editor").then(m => m.CampaignFlowEditor),
  { ssr: false, loading: () => <div className="h-[600px] animate-pulse rounded-xl bg-muted/30" /> }
)

const SOURCES: Record<string, string> = { website: "sourceWebsite", referral: "sourceReferral", cold_call: "sourceColdCall", email: "sourceEmail", social: "sourceSocial", event: "sourceEvent", other: "sourceOther" }
const DELIVERY = ["pending", "sending", "accepted", "delivered", "read", "failed", "unknown", "skipped"] as const

export default function CampaignDetailPage() {
  const t = useTranslations("campaigns")
  const tc = useTranslations("common")
  const ts = useTranslations("segments")
  const locale = useLocale()
  const { moment } = useCardDays()
  const params = useParams()
  const router = useRouter()
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const canWrite = checkPermission(role, "campaigns", "write"), canDelete = checkPermission(role, "campaigns", "delete")
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null)
  const [variants, setVariants] = useState<CampaignVariantResult[]>([])
  const [segment, setSegment] = useState<{ id: string; name: string | null; gone: boolean } | null>(null)
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<"edit" | "copy" | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [checkOpen, setCheckOpen] = useState(false)
  const [schemeOpen, setSchemeOpen] = useState(false)
  const [asking, setAsking] = useState<CampaignAsk | null>(null)
  const [busy, setBusy] = useState(false)
  const orgId = session?.user?.organizationId ? String(session.user.organizationId) : undefined
  const url = `/api/v1/campaigns/${params.id}`

  const fetchCampaign = useCallback(async () => {
    const headers: Record<string, string> = orgId ? { "x-organization-id": orgId } : {}
    try {
      const res = await fetch(`/api/v1/campaigns/${params.id}`, { headers })
      const json = await res.json() as { success?: boolean; data?: CampaignDetail }
      if (json.success && json.data) {
        setCampaign(json.data)
        if (json.data.isAbTest) {
          fetch(`/api/v1/campaigns/${params.id}/variants`, { headers }).then(r => r.json()).then((vj: { success?: boolean; data?: CampaignVariantResult[] }) => {
            if (vj.success) setVariants(vj.data || [])
          }).catch(() => {})
        }
      }
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }, [params.id, orgId])

  useEffect(() => { if (params.id) void fetchCampaign() }, [params.id, fetchCampaign])
  useEffect(() => {
    if (campaign?.type !== "whatsapp" || !["sending", "sent", "failed", "paused"].includes(campaign.status) || form) return
    const timer = setInterval(() => { if (document.visibilityState === "visible") void fetchCampaign() }, 15_000)
    return () => clearInterval(timer)
  }, [campaign?.type, campaign?.status, form, fetchCampaign])

  // The segment by its name: a person does not know it by its id.
  const segmentId = campaign?.recipientMode === "segment" || !campaign?.recipientMode ? campaign?.segmentId : null
  useEffect(() => {
    if (!segmentId) return
    let active = true
    fetch(`/api/v1/segments/${segmentId}`, { headers: orgId ? { "x-organization-id": orgId } : {} })
      .then(async (res) => ({ id: segmentId, name: ((await res.json()) as { data?: { name?: string } }).data?.name ?? null, gone: res.status === 404 }))
      .then((found) => { if (active) setSegment(found) }).catch(() => {})
    return () => { active = false }
  }, [segmentId, orgId])

  // Held still while the form is open: the form fills itself anew from every new object it is given.
  const formData = useMemo(() => campaign ? {
    id: campaign.id, name: campaign.name || "", description: campaign.description || "", type: campaign.type || "email",
    status: campaign.status || "draft", subject: campaign.subject || "", templateId: campaign.templateId || "",
    totalRecipients: String(campaign.totalRecipients ?? 0), budget: String(campaign.budget ?? 0),
    // The whole instant: the date alone moved an edited campaign to midnight.
    scheduledAt: campaign.scheduledAt ?? "",
    recipientMode: campaign.recipientMode ?? undefined, segmentId: campaign.segmentId ?? undefined,
    recipientIds: campaign.recipientIds, recipientSource: campaign.recipientSource ?? undefined,
    flowData: campaign.flowData,
    isAbTest: campaign.isAbTest, abTestType: campaign.abTestType ?? undefined,
    testPercentage: campaign.testPercentage ?? undefined, testDurationHours: campaign.testDurationHours ?? undefined,
    winnerCriteria: campaign.winnerCriteria ?? undefined,
  } : undefined, [campaign])

  const reach = useReach(campaign, campaign !== null && isPlanning(campaign.status), orgId, t)

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-[1400px] animate-pulse space-y-4 py-4">
        <div className="h-11 w-48 rounded-xl bg-muted" />
        <div className="h-72 rounded-3xl bg-muted" />
      </div>
    )
  }

  if (!campaign) {
    return (
      <div className="py-12 text-center text-muted-foreground">
        <p>{t("card.notFound")}</p>
        <Button variant="outline" className="mt-4" onClick={() => router.push("/campaigns")}><ArrowLeft className="mr-2 h-4 w-4" />{t("card.back")}</Button>
      </div>
    )
  }

  /** Every change of the campaign: a refusal is said in words, and the card reads what the server now holds. */
  const change = async (path: string, method: "POST" | "PUT", body: unknown, done: (data: unknown) => void) => {
    setBusy(true)
    try {
      const res = await fetch(path, { method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(orgId ? { "x-organization-id": orgId } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      const json = await res.json().catch(() => null) as { success?: boolean; data?: unknown } | null
      if (!res.ok || !json?.success) { toast.error(campaignRefusalText(json, t, tc("errorGeneric"))); return false }
      done(json.data)
      return true
    } catch { toast.error(tc("errorGeneric")); return false } finally { setBusy(false); setAsking(null); void fetchCampaign() }
  }
  const saySent = (raw: unknown) => {
    const data = (raw ?? {}) as { queued?: number; sent?: number; total?: number; skipped?: number; errors?: unknown[] }
    if (typeof data.queued === "number") { toast.success(t("queuedRecipients", { count: data.queued })); return }
    const count = Number(data.sent || 0), total = Number(data.total || 0), skipped = Number(data.skipped || 0)
    const errors = (Array.isArray(data.errors) ? data.errors : []).filter((item): item is string => typeof item === "string" && Boolean(item))
    const message = skipped > 0 ? t("sentToRecipientsWithSkipped", { count, total, skipped }) : t("sentToRecipients", { count, total })
    const more = errors.length > 0 ? { description: errors.slice(0, 2).join("\n") } : undefined
    // Nothing went: the server gave the campaign back as a draft.
    if (count === 0) toast.error(message, more)
    else toast.success(message, more)
  }
  const onYes = (ask: CampaignAsk, at?: string) => {
    if (ask === "send") void change(`${url}/send`, "POST", undefined, saySent)
    else if (ask === "plan") void change(url, "PUT", { status: "scheduled", scheduledAt: at }, () => toast.success(t("card.planned", { when: moment(at!) })))
    else if (ask === "stop") void change(url, "PUT", { status: "cancelled" }, () => toast.success(t("card.stopped")))
    else void change(`${url}/whatsapp-resume`, "POST", undefined, () => toast.success(t("card.resumed")))
  }
  const wizard = isWizard(campaign)
  /** The wizard's letter is copied into a new wizard draft; the rest opens in the form as a new campaign. */
  const makeCopy = () => {
    if (!wizard) { setForm("copy"); return }
    void change("/api/v1/campaigns", "POST", {
      name: t("copyName", { name: campaign.name ?? "" }), type: "email", subject: campaign.subject ?? "", templateId: campaign.templateId ?? "",
      recipientMode: campaign.recipientMode || "all", segmentId: campaign.segmentId ?? "", recipientIds: campaign.recipientIds ?? [],
      flowData: { wizard: true, ...(isRecord(campaign.flowData) && campaign.flowData.emailLetter ? { emailLetter: campaign.flowData.emailLetter } : {}) },
    }, (data) => router.push(`/campaigns/new?id=${(data as { id: string }).id}`))
  }

  const handleDelete = async () => {
    const res = await fetch(url, { method: "DELETE", headers: orgId ? { "x-organization-id": orgId } : {} })
    if (!res.ok) throw new Error(tc("failedToSave"))
    router.push("/campaigns")
  }

  const planning = isPlanning(campaign.status)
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
  const clicked = recordedCount(record, "totalClicked")
  const percentOf = (counter: "totalOpened" | "totalClicked" | "totalBounced") => {
    const rate = rateOf([record], counter)
    return rate ? Math.round(rate.percent) : null
  }
  const openRate = percentOf("totalOpened")
  const figures = {
    sent: totalSent,
    opened: recordedCount(record, "totalOpened"),
    clicked,
    bounced: recordedCount(record, "totalBounced"),
    // Email sends skip recipients who had already unsubscribed and count them;
    // no other channel writes the column.
    unsubscribed: campaign.type === "email" && (totalSent > 0 || (campaign.totalUnsubscribed ?? 0) > 0) ? campaign.totalUnsubscribed ?? 0 : null,
    spam: recordedCount(record, "totalSpam"),
    openRate,
    clickRate: percentOf("totalClicked"),
    bounceRate: percentOf("totalBounced"),
    notRecorded: totalSent > 0 && campaign.type !== "email",
  }
  // What the campaign cost: its budget once it has gone out — the ROI
  // screen's rule (campaignCost, src/lib/campaigns/roi.ts). This block used to
  // read Campaign.actualCost, which nothing in the product writes, so every
  // live campaign showed a cost of 0 ₼ under three rows all labelled «Cost».
  const cost = campaignCost(campaign)
  const money = (n: number) => `${numText(n, locale, 2)} ₼`
  const budget = campaign.budget ? money(campaign.budget) : t("card.noBudget")
  const moneyRows = [
    { key: "budget", label: t("budget"), value: budget },
    { key: "cost", label: tc("cost"), value: cost > 0 ? money(cost) : "—", hint: t("detailCostHint") },
    { key: "per-send", label: t("detailCostPerSend"), value: cost > 0 && totalSent > 0 ? money(cost / totalSent) : "—" },
    // Clicks are recorded on e-mail alone; elsewhere there is nothing to divide by.
    { key: "per-click", label: t("detailCostPerClick"), value: cost > 0 && clicked ? money(cost / clicked) : "—" },
  ]

  const channel = ({ email: t("typeEmail"), sms: t("typeSms"), whatsapp: t("typeWhatsapp"), telegram: t("typeTelegram") } as Record<string, string>)[campaign.type] || campaign.type
  const mode = campaign.recipientMode || (campaign.segmentId ? "segment" : "all")
  const source = campaign.recipientSource ?? ""
  const people = mode === "segment"
    ? !campaign.segmentId ? t("card.to.segmentNone") : segment?.id === campaign.segmentId && segment.gone ? t("card.to.segmentGone") : segment?.id === campaign.segmentId && segment.name ? t("card.to.segment", { name: segment.name }) : t("segment")
    : mode === "source" ? (source ? t("card.to.source", { name: SOURCES[source] ? ts(SOURCES[source]) : source }) : t("card.to.sourceNone"))
    : mode === "manual" ? t("card.to.manual", { count: campaign.recipientIds?.length ?? 0 })
    : t(mode === "contacts" ? "card.to.contacts" : mode === "leads" ? "card.to.leads" : "card.to.all")

  const message = campaignMessage(campaign)
  const group = campaignGroup(campaign, { nobody: reach.nobody }, Date.now())
  const acts = bandActs(group, { write: canWrite, wizard, whatsapp: campaign.type === "whatsapp" })
  // The delivery history of a WhatsApp campaign that has started is kept: the server refuses to delete it.
  const mayDelete = canDelete && (campaign.type !== "whatsapp" || planning)
  const delivery = campaign.whatsappDelivery ?? {}
  const waiting = delivery.pending || 0

  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="campaign-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Button variant="ghost" className="h-11 rounded-xl px-3" onClick={() => router.push("/campaigns")}><ArrowLeft className="mr-2 h-4 w-4" />{t("card.back")}</Button>
          <MadeThrough type="campaign" id={campaign.id} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <HelpButton slug="campaign-detail" variant="label" className="max-[640px]:h-11 max-[640px]:!rounded-xl max-[640px]:px-3 max-[640px]:[&_svg]:mr-1" />
          <MoreActions
            className="!flex-none" triggerClassName="min-h-11 whitespace-nowrap max-[640px]:px-3"
            items={[
              ...(canWrite && planning && !wizard && !acts.includes("edit") ? [{ id: "edit", icon: <Pencil />, label: t("card.edit"), sub: t("card.editText"), testId: "campaign-more-edit", onClick: () => setForm("edit") }] : []),
              ...(canWrite && !acts.includes("copy") ? [{ id: "copy", icon: <CopyPlus />, label: t("card.copy"), sub: t("card.copyText"), testId: "campaign-more-copy", onClick: makeCopy }] : []),
              ...(mayDelete ? [{ id: "delete", icon: <Trash2 />, label: tc("delete"), sub: t("card.deleteText"), danger: true, testId: "campaign-more-delete", onClick: () => setDeleteOpen(true) }] : []),
            ]}
          />
        </div>
      </div>

      <CampaignHero
        campaign={campaign} group={group} channel={channel} about={`${channel} · ${people}`} reach={reach.count} waiting={waiting}
        reason={campaign.whatsappPace?.reason ?? null} opened={openRate === null ? null : `${openRate}%`} budget={budget}
        canWrite={canWrite} busy={busy} asking={asking}
        // A WhatsApp campaign is asked about in its own check: the number's quality, the limit, who never wrote.
        onAsk={(ask) => { if (ask === "send" && campaign.type === "whatsapp") setCheckOpen(true); else setAsking(ask) }}
        onYes={onYes}
        onAct={(act) => {
          if (act === "edit") setForm("edit")
          else if (act === "copy") makeCopy()
          else void change(url, "PUT", { status: "draft" }, () => toast.success(t("card.unplanned")))
        }}
      />

      <div className="grid items-start gap-4 @[860px]:grid-cols-[minmax(0,1fr)_minmax(0,330px)] @[1100px]:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <div className="grid min-w-0 gap-4">
          {campaign.type === "whatsapp" && Object.keys(delivery).length > 0 && (
            <Block title={t("whatsappDeliveryTitle")} testId="campaign-delivery">
              <div className="grid gap-4">
                <WhatsAppCampaignPace status={campaign.status} pace={campaign.whatsappPace} />
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 @[640px]:grid-cols-4" aria-live="polite">
                  {DELIVERY.map(status => (
                    <div key={status}><div className="text-sm text-muted-foreground">{t(`delivery_${status}`)}</div><div className="text-xl font-bold tabular-nums">{numText(delivery[status] || 0, locale)}</div></div>
                  ))}
                </div>
                <p className="text-sm text-muted-foreground">{t("whatsappDeliveryHint")}</p>
                {(delivery.unknown || 0) > 0 && <p role="status" className="text-sm text-amber-800 dark:text-amber-300">{t("whatsappUnknownHint")}</p>}
                <WhatsAppCampaignDeliveries campaignId={campaign.id} orgId={orgId} />
              </div>
            </Block>
          )}
          {!planning && <ResultsBlock figures={figures} />}
          {campaign.isAbTest && (
            <VariantsBlock variants={variants} subject={campaign.subject || campaign.name || ""} started={!planning}>
              {campaign.winnerSelectedAt && <p className="mt-3 text-sm text-muted-foreground">{t("card.winnerAt", { when: moment(campaign.winnerSelectedAt) })}</p>}
            </VariantsBlock>
          )}
          <MessageBlock message={message} campaign={campaign} went={!planning} orgId={orgId} />
        </div>

        <div className="grid min-w-0 gap-4">
          <Block title={t("recipients")} testId="campaign-audience">
            <p className="font-semibold [overflow-wrap:anywhere]" data-testid="campaign-to">{people}</p>
            {planning ? <>
              {reach.problem && <p role="status" className="mt-2 text-sm text-red-700 dark:text-red-400">{reach.problem}</p>}
              {reach.count !== null && <Row label={t("card.willGet")} testId="campaign-reach">{numText(reach.count, locale)}</Row>}
              {reach.left.length > 0 && <div className="mt-1 border-t pt-2 text-sm">
                <p className="font-medium">{t("card.leftTitle")}</p>
                {reach.left.map((row) => <Row key={row.label} label={row.label}>{numText(row.count, locale)}</Row>)}
              </div>}
              {campaign.type === "sms" && <p className="mt-2 text-sm text-muted-foreground">{t("card.smsCount")}</p>}
            </> : <Row label={t("card.chosen")}>{numText(campaign.totalRecipients ?? 0, locale)}</Row>}
          </Block>

          <Block title={<span data-testid="campaign-money">{t("detailMoney")}</span>}>
            {moneyRows.map(row => <Row key={row.key} label={row.label} hint={row.hint} testId={`campaign-money-${row.key}`}>{row.value}</Row>)}
          </Block>

          <Block title={t("card.about")}>
            {campaign.description && <p className="mb-2 whitespace-pre-line [overflow-wrap:anywhere]">{campaign.description}</p>}
            <Row label={tc("createdAt")}>{moment(campaign.createdAt)}</Row>
            {campaign.scheduledAt && campaign.status !== "draft" && <Row label={t("card.plannedFor")}>{moment(campaign.scheduledAt)}</Row>}
            {campaign.sentAt && <Row label={t("card.sentAt")}>{moment(campaign.sentAt)}</Row>}
          </Block>

          <AdvisorRecordWidget entityType="campaign" entityId={campaign.id} orgId={orgId} title={t("card.advisor")} />
        </div>
      </div>

      {/* The scheme is a drawing: nothing of the sending reads its steps, and the block says so. */}
      <Block
        title={t("card.scheme")} testId="campaign-scheme"
        side={<Button variant="outline" className="h-11 rounded-xl" aria-expanded={schemeOpen} onClick={() => setSchemeOpen((open) => !open)}>{schemeOpen ? t("card.schemeHide") : t("card.schemeShow")}</Button>}
      >
        <p className="text-sm text-muted-foreground">{t("card.schemeText")}</p>
        {schemeOpen && <div className="mt-3">
          <CampaignFlowEditor
            flowData={isCampaignFlowData(campaign.flowData) ? campaign.flowData : null}
            readOnly={!planning || !canWrite}
            onSave={async (data) => {
              await change(url, "PUT", { flowData: { ...(isRecord(campaign.flowData) ? campaign.flowData : {}), ...data } }, () => toast.success(t("card.schemeSaved")))
            }}
          />
        </div>}
      </Block>

      <CampaignForm
        open={form !== null} onOpenChange={(open) => { if (!open) setForm(null) }} onSaved={fetchCampaign} orgId={orgId}
        startAsCopy={form === "copy"} onCopied={(id) => router.push(`/campaigns/${id}`)}
        initialData={formData}
      />
      <WhatsAppSendCheck
        campaignId={checkOpen ? campaign.id : null}
        orgId={orgId}
        onClose={() => setCheckOpen(false)}
        onSent={(said) => { setCheckOpen(false); toast.success(said); void fetchCampaign() }}
      />
      <DeleteConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={handleDelete} title={t("deleteCampaign")} itemName={campaign.name ?? undefined} />
    </div>
  )
}
