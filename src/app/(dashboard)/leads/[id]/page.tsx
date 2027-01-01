"use client"

/**
 * One lead. What stands on the screen is src/components/person-card/lead-card.tsx (owner 2026-12-25, mock-up
 * docs/mockups/lead-card-2); this page reads the lead itself with the reader's field rights and gives it the edit
 * window, the conversion, the facts and Da Vinci's tools.
 */
import { baseRoleOf } from "@/lib/role-ids"
import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Award, Building2, CalendarDays, ClipboardCheck, Globe, Lightbulb, Link2, Mail, Phone, Send, UserRound, Zap } from "lucide-react"
import { toast } from "sonner"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { OwnFieldsCard, useOwnFieldsAccess } from "@/components/custom-fields/own-fields-card"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { HelpVideoButton } from "@/components/help/help-video-button"
import { LeadConvertDialog } from "@/components/lead-convert-dialog"
import { LeadForm } from "@/components/lead-form"
import { LeadMoodTool, LeadTasksTool, LeadTextTool } from "@/components/leads/lead-ai-tools"
import { LeadAssignee } from "@/components/leads/lead-assignee"
import { LeadCallAnalytics } from "@/components/leads/lead-call-analytics"
import { LeadCompanyLink } from "@/components/leads/lead-company-link"
import { LeadVoicePermission } from "@/components/leads/lead-voice-permission"
import { LeadCard } from "@/components/person-card/lead-card"
import { LeadFacts, type LeadFact } from "@/components/person-card/lead-facts"
import type { LeadTool } from "@/components/person-card/lead-widgets"
import { RecordEditButton } from "@/components/record-actions/record-title"
import { EnrollInSequenceDialog } from "@/components/sequences/enroll-in-sequence-dialog"
import { PersonSequenceCard } from "@/components/sequences/person-sequence-card"
import { useAutoTour, useTour } from "@/components/tour/tour-provider"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { useFieldPermissions } from "@/hooks/use-field-permissions"
import { VOICE_RECORD_CHANGED_EVENT, type VoiceRecordChangedDetail } from "@/lib/ai/voice/voice-confirmation"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { defaultCurrencyCode } from "@/lib/currency"
import { formatDate } from "@/lib/format-date"
import { checkPermission, type Role } from "@/lib/permissions"
import { useCategoryLabel } from "@/lib/status-labels"

interface Lead {
  id: string
  contactName: string
  companyName: string | null
  /** The linked company card (src/lib/leads/lead-company.ts). */
  company?: { id: string; name: string } | null
  email: string | null
  phone: string | null
  phoneWhatsApp: string | null
  telegramHandle: string | null
  source: string | null
  sourceDetail: string | null
  sourceProfileUrl: string | null
  interest: string | null
  brand: string | null
  category: string | null
  status: string
  priority: string
  score: number
  scoreDetails: { factors?: Record<string, number>; reasoning?: string; aiPowered?: boolean } | null
  estimatedValue: number | null
  /** Values of the organisation's own fields; absent when hidden from this role. */
  customFields?: Record<string, unknown> | null
  notes: string | null
  salesCallOutcomes?: string[]
  customerStage?: string | null
  customerStageReason?: string | null
  customerStageUpdatedAt?: string | null
  assignedTo: string | null
  assignedToName: string | null
  pipelineId: string | null
  pipeline: { name: string } | null
  convertedAt: string | null
  lastScoredAt: string | null
  createdAt: string
  updatedAt: string
}

const SOURCES: Record<string, string> = { tiktok: "TikTok", facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", telegram: "Telegram", vkontakte: "VKontakte", sms: "SMS", "web-chat": "Web chat" }
const SOURCE_KEYS: Record<string, string> = { website: "sourceWebsite", referral: "sourceReferral", cold_call: "sourceColdCall", linkedin: "sourceLinkedin", inbound_call: "sourceInboundCall", email: "sourceEmail", event: "sourceEvent", other: "sourceOther" }
/** Where our own code puts a lead from, in words: «demo» and «demo:website» are its codes. */
const OWN_SOURCES: Record<string, string> = { demo: "lead.source.demo", booking: "lead.source.booking" }
const machineWritten = (text: string) => /^[a-z_-]+:[\w./-]*$/i.test(text)

/** The seller's report in the words of the call itself: «Maraqlanan izləyici» is a word of the monitoring, not of a sale. */
const REPORT_WORDS: Record<string, string> = { sales_contacted: "call.talked", unable_to_contact: "call.missed", interested: "out.interested", potential: "out.potential", sold: "out.sold", not_sold: "out.notSold", no_result: "out.noResult" }

export default function LeadDetailPage() {
  const t = useTranslations("leads")
  const tp = useTranslations("personCard")
  const tc = useTranslations("common")
  const locale = useLocale()
  const router = useRouter()
  const id = useParams().id as string
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId ? String(session.user.organizationId) : undefined
  const userId = session?.user?.id
  const role = session?.user?.role ?? ""
  const { isVisible, isEditable } = useFieldPermissions("lead")
  const { has } = useOrgModules()
  const ownFields = useOwnFieldsAccess("/api/v1/leads", orgId)
  const categoryLabel = useCategoryLabel("common", ["vip", "regular", "partner", "prospect", "inactive"])
  useAutoTour("leadDetail")
  const { startTour, resetTour } = useTour()
  const showTour = () => { resetTour("leadDetail"); setTimeout(() => startTour("leadDetail"), 50) }

  const [lead, setLead] = useState<Lead | null>(null)
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<"edit" | "convert" | "delete" | "sequence" | null>(null)
  const [sequenceReload, setSequenceReload] = useState(0)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/leads/${id}`, { headers: orgId ? { "x-organization-id": orgId } : {} })
      const json = await res.json()
      if (json.success) setLead(json.data)
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }, [id, orgId])
  // Depends on WHO is signed in, never on the session object: next-auth makes a new one on every read.
  useEffect(() => { if (id && orgId) void load() }, [id, orgId, load])

  // A voice edit to THIS lead was just saved: show the new values, so the user can see on the card whether everything is right.
  useEffect(() => {
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<VoiceRecordChangedDetail>).detail
      if (detail?.entityType === "lead" && detail.entityId === id) void load()
    }
    window.addEventListener(VOICE_RECORD_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(VOICE_RECORD_CHANGED_EVENT, onChanged)
  }, [id, load])

  if (loading) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <div className="h-40 animate-pulse rounded-2xl bg-muted" />
        <div className="h-96 animate-pulse rounded-2xl bg-muted" />
      </div>
    )
  }
  const back = <Button variant="ghost" size="sm" className="w-fit gap-1.5 px-2 text-sm" onClick={() => router.push("/leads")}><ArrowLeft className="h-4 w-4" />{tp("lead.back")}</Button>
  if (!lead) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Card><CardContent className="pt-6"><p className="text-center text-muted-foreground">{t("detailNotFound")}</p></CardContent></Card>
      </div>
    )
  }

  const seen = <T,>(field: string, value: T | null | undefined): T | null => (isVisible(field) && value ? value : null)
  const mayWrite = !role || checkPermission(role as Role, "leads", "write")
  const mayWriteField = (field: string) => mayWrite && isVisible(field) && isEditable(field)
  const manages = ["admin", "manager", "superadmin"].includes(role)
  const mayReport = manages || (baseRoleOf(role) === "sales" && lead.assignedTo === userId)
  const source = lead.source ? SOURCES[lead.source] ?? (OWN_SOURCES[lead.source] ? tp(OWN_SOURCES[lead.source] as "lead.source.demo") : SOURCE_KEYS[lead.source] ? t(SOURCE_KEYS[lead.source] as "sourceWebsite") : lead.source) : null
  const day = (value: string) => formatDate(value, locale, { day: "numeric", month: "long", year: "numeric" })
  const profile = lead.sourceProfileUrl && /^https?:\/\//.test(lead.sourceProfileUrl) ? lead.sourceProfileUrl : null
  const telegram = seen("telegramHandle", lead.telegramHandle)
  const outcomes = lead.salesCallOutcomes?.length ? lead.salesCallOutcomes : lead.customerStage ? [lead.customerStage] : []
  const link = "text-orange-700 underline-offset-4 hover:underline dark:text-orange-300"
  const facts: LeadFact[] = [
    { icon: <UserRound />, tone: lead.assignedTo ? "good" : "warn", label: tp("lead.owner"), value: isVisible("assignedTo") ? <LeadAssignee leadId={id} orgId={orgId} userId={userId} assignedTo={lead.assignedTo} name={lead.assignedToName} mayReassign={manages} onChanged={() => void load()} /> : null },
    ...(isVisible("companyName") ? [{ icon: <Building2 />, label: t("modalCompany"), value: <LeadCompanyLink leadId={id} orgId={orgId} companyName={lead.companyName} company={lead.company ?? null} editable={isEditable("companyName") && mayWrite} onChanged={() => void load()} /> }] : []),
    ...(isVisible("phone") && !lead.phone ? [{ icon: <Phone />, label: tc("phone"), value: null, add: tp("facts.addPhone") }] : []),
    ...(isVisible("email") && !lead.email ? [{ icon: <Mail />, label: tp("facts.email"), value: null, add: tp("facts.addEmail") }] : []),
    { icon: <Send />, tone: "teal", label: "Telegram", value: telegram ? <a href={`https://t.me/${telegram.replace(/^@/, "")}`} target="_blank" rel="noopener noreferrer" className={link}>{telegram}</a> : null },
    ...(isVisible("source") ? [{ icon: <Globe />, tone: "violet" as const, label: tp("lead.from"), value: source, sub: lead.sourceDetail && !machineWritten(lead.sourceDetail) ? lead.sourceDetail : null, add: tp("facts.addSource") }] : []),
    { icon: <Link2 />, label: t("sourceProfileUrl"), value: profile ? <a href={profile} target="_blank" rel="noopener noreferrer" className={link}>{profile.replace(/^https?:\/\/(www\.)?/, "")}</a> : null },
    { icon: <Award />, label: tp("facts.brand"), value: seen("brand", lead.brand) },
    { icon: <CalendarDays />, tone: "teal", label: tp("facts.since"), value: day(lead.createdAt), sub: lead.convertedAt ? `${tp("lead.stage.converted")}: ${day(lead.convertedAt)}` : null },
    { icon: <ClipboardCheck />, tone: "good", label: tp("lead.report"), value: outcomes.length ? outcomes.map((code) => tp(REPORT_WORDS[code] ?? "call.subject")).join(", ") : null, sub: [lead.customerStageReason, lead.customerStageUpdatedAt ? day(lead.customerStageUpdatedAt) : null].filter(Boolean).join(". ") },
  ]
  const forTools = { id: lead.id, email: seen("email", lead.email), phone: seen("phone", lead.phone), phoneWhatsApp: seen("phone", lead.phoneWhatsApp), telegramHandle: telegram }
  const tools: LeadTool[] = [
    { id: "text", icon: "documents/contract", label: tp("lead.tool.text"), body: () => <LeadTextTool lead={forTools} onSent={() => void load()} /> },
    { id: "tasks", icon: "documents/handover", label: tp("lead.tool.tasks"), body: () => <LeadTasksTool leadId={id} onCreated={() => void load()} /> },
    { id: "calls", icon: "modules/calls", label: tp("lead.tool.calls"), body: () => <LeadCallAnalytics leadId={id} organizationId={orgId} /> },
    { id: "mood", icon: "cards/mood", label: tp("lead.tool.mood"), body: () => <LeadMoodTool leadId={id} /> },
    ...(has("ai") ? [{ id: "risk", icon: "modules/advisor", label: tp("lead.tool.risk"), body: () => <AdvisorRecordWidget entityType="lead" entityId={id} orgId={orgId} title={tp("extra.risk")} /> }] : []),
  ]
  const remove = async () => {
    const res = await fetch(`/api/v1/leads/${id}`, { method: "DELETE", headers: orgId ? { "x-organization-id": orgId } : {} })
    if (!res.ok) { toast.error(tp("w.failed")); return }
    router.push("/leads")
  }

  return (
    <>
      <LeadCard
        lead={{
          id: lead.id, contactName: lead.contactName, company: isVisible("companyName") ? lead.company ?? (lead.companyName ? { name: lead.companyName } : null) : null, source: isVisible("source") ? source : null, email: forTools.email, phone: forTools.phone, phoneWhatsApp: forTools.phoneWhatsApp,
          status: lead.status, createdAt: lead.createdAt, score: lead.score, scoreDetails: lead.scoreDetails, scored: Boolean(lead.lastScoredAt) && isVisible("score"),
          interest: seen("interest", lead.interest), notes: seen("notes", lead.notes), estimatedValue: seen("estimatedValue", lead.estimatedValue), product: lead.pipeline?.name ?? (lead.category ? categoryLabel(lead.category) : null), priority: seen("priority", lead.priority),
        }}
        orgId={orgId} userId={userId} mayReport={mayReport} currency={defaultCurrencyCode()} showScore={isVisible("score")}
        mayEdit={{ value: mayWriteField("estimatedValue"), priority: mayWriteField("priority"), notes: mayWriteField("notes") }}
        back={back}
        head={(
          <>
            <MadeThrough type="lead" id={lead.id} />
            <HelpVideoButton />
            <HelpButton slug="lead-detail" variant="label" className="h-10 rounded-lg px-3.5 text-sm max-sm:px-2.5" />
            {mayWrite && <RecordEditButton label={tc("edit")} hint={t("actions.editSub")} onClick={() => setOpen("edit")} testId="lead-edit-open" />}
          </>
        )}
        extraMore={[
          { id: "sequence", label: tp("more.sequence"), sub: tp("more.sequenceSub"), icon: <Zap />, onClick: () => setOpen("sequence"), testId: "lead-action-sequence" },
          { id: "how", label: tp("head.how"), sub: tp("head.howHint"), icon: <Lightbulb />, onClick: showTour, testId: "card-how" },
        ]}
        facts={(
          <>
            <LeadFacts facts={facts} onAdd={mayWrite ? () => setOpen("edit") : undefined}>
              {/* Whether an AI may call this person; draws nothing where AI calls are not on. */}
              <LeadVoicePermission cell key={`${lead.id}:${lead.updatedAt}`} leadId={lead.id} organizationId={orgId} />
            </LeadFacts>
            {isVisible("customFields") && ownFields.fields.length > 0 && <OwnFieldsCard wall access={ownFields} record="lead" api="/api/v1/leads" recordId={id} values={lead.customFields} canWrite={mayWrite} orgId={orgId} onSaved={() => void load()} />}
          </>
        )}
        tools={tools}
        extra={<PersonSequenceCard mode="entity" entityType="lead" entityId={id} reloadToken={sequenceReload} />}
        onEdit={() => setOpen("edit")} onConvert={() => setOpen("convert")} onDelete={() => setOpen("delete")} onChanged={load}
      />

      <LeadForm open={open === "edit"} onOpenChange={(shown) => setOpen(shown ? "edit" : null)} onSaved={() => { setOpen(null); void load() }} initialData={lead} orgId={orgId} />
      {open === "convert" && (
        <LeadConvertDialog
          open onOpenChange={(shown) => { if (!shown) setOpen(null) }} lead={lead} orgId={orgId}
          onConverted={(deal) => { setOpen(null); if (deal) router.push(`/deals/${deal.id}`); else void load() }}
        />
      )}
      <EnrollInSequenceDialog open={open === "sequence"} onClose={() => setOpen(null)} entityType="lead" entityIds={[id]} entityName={lead.contactName} onDone={() => setSequenceReload((n) => n + 1)} />
      <DeleteConfirmDialog open={open === "delete"} onOpenChange={(shown) => { if (!shown) setOpen(null) }} onConfirm={remove} title={t("deleteLead")} itemName={lead.contactName} />
    </>
  )
}
