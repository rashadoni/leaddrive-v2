"use client"

import { useEffect, useMemo, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations, useLocale } from "next-intl"
import { BANK_FIELDS } from "@/lib/companies/bank-requisites"
import { formatDate } from "@/lib/format-date"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CardSignatures } from "@/components/signatures/card-signatures"
import { CompanyContracts, useCompanyContracts } from "@/components/contracts/company-contracts"
import {
  ArrowLeft, Building2, Globe, Mail, Phone, MapPin, Users,
  DollarSign, Loader2, ChevronDown, ChevronRight, Clock, Briefcase,
  TicketCheck, TrendingUp, Activity, Handshake, MessageSquare, Plus, FileText
} from "lucide-react"
import { ActionTile, RecordActionBar, RecordDocTiles, type DocTile } from "@/components/record-actions/record-actions"
import { RecordEditButton } from "@/components/record-actions/record-title"
import { ColorStatCard } from "@/components/color-stat-card"
import { InfoHint } from "@/components/info-hint"
import { CompanyForm } from "@/components/company-form"
import { DealForm } from "@/components/deal-form"
import { CompanyPeople } from "@/components/companies/company-people"
import { CompanyActivityNote } from "@/components/companies/company-activity-note"
import { CompanyLeads, useCompanyLeads } from "@/components/companies/company-leads"
import { useStageLabel } from "@/lib/status-labels"
import { pipelineText } from "@/lib/companies/pipeline-text"
import { useFieldPermissions } from "@/hooks/use-field-permissions"
import { checkPermission, type Role } from "@/lib/permissions"
import { OwnFieldsCard, useOwnFieldsAccess } from "@/components/custom-fields/own-fields-card"
import { ClickToCallButton } from "@/components/call-widget"
import { BrowserCallAction } from "@/components/leads/lead-browser-call-action"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { CompanyMonitoringLink } from "@/components/social/company-monitoring-link"
import { CompanyPhoneOrders, PharmacySourceNote } from "@/components/pharmacy-orders/company-phone-orders"

interface CompanyDetail {
  id: string
  name: string
  industry: string | null
  website: string | null
  phone: string | null
  email: string | null
  address: string | null
  city: string | null
  country: string | null
  status: string
  employeeCount: number | null
  annualRevenue: number | null
  description: string | null
  voen: string | null
  director: string | null
  bankName?: string | null
  bankCode?: string | null
  bankSwift?: string | null
  bankAccount?: string | null
  bankVoen?: string | null
  bankCorrAccount?: string | null
  slaPolicyId: string | null
  creditLimit: number | null
  creditCurrency: string | null
  category: string
  managerId: string | null
  /** Set on a pharmacy from Zeytun's 1C list: 1C owns its name, address, city and phone. */
  externalSource: string | null
  externalSyncedAt: string | null
  externalRemovedAt: string | null
  /** Values of the organisation's own fields; absent when hidden from this role. */
  customFields?: Record<string, unknown> | null
  createdAt: string
  contacts: Array<{ id: string; fullName: string; position: string | null; email: string | null; phone: string | null }>
  deals: Array<{ id: string; name: string; stage: string; valueAmount: number | string; currency: string; createdAt: string }>
  activities: Array<{ id: string; type: string; subject: string | null; relatedType?: string | null; createdAt: string }>
}

interface TimelineEntry {
  id: string
  type: "activity" | "deal" | "ticket" | "call" | "email" | "message"
  title: string
  subtitle?: string
  date: string
  meta?: Record<string, any>
}

const STAGE_COLORS: Record<string, string> = {
  LEAD: "bg-indigo-100 text-indigo-700",
  QUALIFIED: "bg-blue-100 text-blue-700",
  PROPOSAL: "bg-amber-100 text-amber-700",
  NEGOTIATION: "bg-orange-100 text-orange-700",
  WON: "bg-green-100 text-green-700",
  LOST: "bg-red-100 text-red-700",
}

const ACTIVITY_ICONS: Record<string, string> = {
  meeting: "🤝", email: "📧", call: "📞", note: "📝", task: "✅",
}

function TimelineIcon({ type, activityType }: { type: string; activityType?: string }) {
  if (type === "deal") return <Handshake className="h-4 w-4 text-indigo-500" />
  if (type === "ticket") return <TicketCheck className="h-4 w-4 text-amber-500" />
  if (type === "call") return <Phone className="h-4 w-4 text-emerald-500" />
  if (type === "email") return <Mail className="h-4 w-4 text-blue-500" />
  if (type === "message") return <MessageSquare className="h-4 w-4 text-sky-500" />
  const emoji = ACTIVITY_ICONS[activityType || ""] || "📌"
  return <span className="text-base leading-none">{emoji}</span>
}

import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import { useDealChangeWords } from "@/components/deals/deal-change-words"

/** The tabs a link may open by name («?tab=contacts»); «contracts» also needs the module. */
const LINKABLE_TABS = ["contacts", "deals", "leads", "timeline"]

/** The company's status in the reader's words, not the stored code («active» in an English badge, audit 2026-12-03). */
const COMPANY_STATUS_KEYS: Record<string, string> = { active: "statusActive", prospect: "statusProspect", inactive: "statusInactive" }

export default function CompanyDetailPage() {
  const params = useParams()
  // «?tab=contracts» — the link from a contract to its company opens the «Договоры» tab
  const openTab = useSearchParams()?.get("tab") ?? null
  const { rows: contractRows, available: contractsAvailable } = useCompanyContracts(String(params.id))
  const router = useRouter()
  const { data: session } = useSession()
  const t = useTranslations("companies")
  const tc = useTranslations("common")
  const dealChangeWords = useDealChangeWords()
  const tv = useTranslations("companyVoen")
  const tb = useTranslations("companyBank")
  const tp = useTranslations("pharmacyPhoneOrders")
  const tcc = useTranslations("companyContracts")
  const stageLabel = useStageLabel()
  const locale = useLocale()
  const [company, setCompany] = useState<CompanyDetail | null>(null)
  useAutoTour("companyDetail")
  const [loading, setLoading] = useState(true)
  const [editOpen, setEditOpen] = useState(false)
  const [dealOpen, setDealOpen] = useState(false)
  // The tab a document tile opened; it counts only while the address asks for the same tab it was picked under.
  const [picked, setPicked] = useState<{ tab: string; url: string | null } | null>(null)
  const [pricingProfile, setPricingProfile] = useState<any>(null)
  const [pricingLoading, setPricingLoading] = useState(false)
  const [pricingSales, setPricingSales] = useState<any[]>([])
  const [expandedPricingCats, setExpandedPricingCats] = useState<Set<string>>(new Set())
  const [timeline, setTimeline] = useState<TimelineEntry[]>([])
  const [timelineLoading, setTimelineLoading] = useState(false)
  const [callHistory, setCallHistory] = useState<any[]>([])
  const [callsLoading, setCallsLoading] = useState(false)
  const orgId = session?.user?.organizationId
  const tlc = useTranslations("leadCompany")
  const { leads: companyLeads, reload: reloadCompanyLeads } = useCompanyLeads(String(params.id), orgId ? String(orgId) : undefined)
  const { isVisible, isEditable } = useFieldPermissions("company")
  const role = session?.user?.role
  const mayWrite = !role || checkPermission(role as Role, "companies", "write")
  const ownFields = useOwnFieldsAccess("/api/v1/companies", orgId ? String(orgId) : undefined)
  // A new deal from this page is this company's. One object for as long as the
  // company is the same: the form starts over whenever its initial data changes.
  const companyId = company?.id
  const companyName = company?.name
  const newDealData = useMemo(
    () => (companyId ? { companyId, company: { id: companyId, name: companyName } } : undefined),
    [companyId, companyName],
  )

  const fetchCompany = async () => {
    try {
      const res = await fetch(`/api/v1/companies/${params.id}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success && json.data) setCompany(json.data)
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }

  const fetchPricing = async () => {
    if (!orgId) return
    setPricingLoading(true)
    try {
      const headers = { "x-organization-id": String(orgId) }
      const res = await fetch(`/api/v1/pricing/profiles?companyId=${params.id}&all=true`, { headers })
      const json = await res.json()
      if (json.success && json.data.profiles?.length > 0) {
        const profile = json.data.profiles[0]
        setPricingProfile(profile)
        const salesRes = await fetch(`/api/v1/pricing/additional-sales?profileId=${profile.id}`, { headers })
        const salesJson = await salesRes.json()
        if (salesJson.success) setPricingSales(salesJson.data.sales || [])
      }
    } catch (err) { console.error(err) } finally { setPricingLoading(false) }
  }

  const fetchTimeline = async () => {
    if (!orgId || !params.id) return
    setTimelineLoading(true)
    try {
      const res = await fetch(`/api/v1/companies/${params.id}/timeline`, {
        headers: { "x-organization-id": String(orgId) },
      })
      const json = await res.json()
      if (json.success) setTimeline(json.data.timeline)
    } catch (err) { console.error(err) } finally { setTimelineLoading(false) }
  }

  const loadCallHistory = async () => {
    setCallsLoading(true)
    try {
      const res = await fetch(`/api/v1/calls?companyId=${params.id}&limit=20`)
      const json = await res.json()
      if (json.success) setCallHistory(json.data || [])
    } catch { /* ignore */ }
    finally { setCallsLoading(false) }
  }

  useEffect(() => { if (params.id) fetchCompany() }, [params.id, session?.user?.id, session?.user?.organizationId])
  useEffect(() => { if (params.id && orgId) { fetchPricing(); fetchTimeline() } }, [params.id, orgId])
  if (loading) {
    return <div className="space-y-6"><div className="animate-pulse"><div className="h-64 bg-muted rounded-lg" /></div></div>
  }

  if (!company) {
    return <div className="text-center py-12 text-muted-foreground">{t("companyNotFound")}</div>
  }

  // Закрытая сделка не активна ни под каким написанием: иначе KPI «Активные
  // сделки» и «Воронка» на карточке компании завышены на уже закрытые деньги.
  const activeDeals = company.deals?.filter(
    d => !["WON", "LOST"].includes(canonicalDealStage(d.stage)),
  ) || []
  const pipelineValue = pipelineText(activeDeals)
  const stageColor = (stage: string) => STAGE_COLORS[canonicalDealStage(stage)] || STAGE_COLORS[stage] || ""
  const urlTab = openTab && LINKABLE_TABS.includes(openTab) ? openTab : openTab === "contracts" && contractsAvailable ? "contracts" : null
  const defaultTab = company.externalSource ? "phone-orders" : urlTab ?? "overview"
  const tabValue = picked && picked.url === urlTab ? picked.tab : defaultTab
  const openTab_ = (tab: string) => {
    setPicked({ tab, url: urlTab })
    requestAnimationFrame(() => document.querySelector('[data-tour-id="company-tabs"]')?.scrollIntoView?.({ behavior: "smooth", block: "start" }))
  }
  const mayDeals = Boolean(role && checkPermission(role as Role, "deals", "write"))
  const mayContracts = contractsAvailable && Boolean(role && checkPermission(role as Role, "contracts", "write"))
  const docTiles: DocTile[] = [
    {
      id: "contacts", label: t("tabContacts"), count: company.contacts?.length ?? 0,
      status: company.contacts?.length ? company.contacts.slice(0, 2).map(c => c.fullName).join(", ") : t("actions.none"),
      onOpen: () => openTab_("contacts"),
      create: mayWrite ? { label: t("actions.addContact"), onClick: () => openTab_("contacts"), testId: "company-doc-add-contact" } : undefined,
    },
    {
      id: "deals", label: t("tabDeals"), count: company.deals?.length ?? 0,
      status: activeDeals.length ? t("actions.activeDeals", { count: activeDeals.length, value: pipelineValue }) : t("actions.none"),
      onOpen: () => openTab_("deals"),
      create: mayDeals ? { label: t("newDeal"), onClick: () => setDealOpen(true), testId: "company-doc-new-deal" } : undefined,
    },
    ...(contractsAvailable ? [{
      id: "contracts", label: tcc("tab"), count: contractRows?.length ?? null,
      status: contractRows?.length ? t("actions.latest", { name: contractRows[0].contractNumber || contractRows[0].title || "—" }) : t("actions.none"),
      onOpen: () => openTab_("contracts"),
      create: mayContracts ? { label: t("actions.newContract"), href: `/contracts/new?company=${encodeURIComponent(company.id)}`, testId: "company-doc-new-contract" } : undefined,
    }] : []),
    ...(companyLeads ? [{
      id: "leads", label: tlc("tab"), count: companyLeads.length,
      status: companyLeads.length ? t("actions.latest", { name: companyLeads[0].contactName }) : t("actions.none"),
      onOpen: () => openTab_("leads"),
    }] : []),
  ]
  /** Contacts and deals changed from this page show in the timeline too. */
  const refresh = async () => { await Promise.all([fetchCompany(), fetchTimeline()]) }
  const daysAsClient = Math.floor((Date.now() - new Date(company.createdAt).getTime()) / 86400000)

  const kpiCards = [
    { label: t("kpiContacts"), value: company.contacts?.length || 0, bg: "bg-primary", icon: <Users className="h-4 w-4 opacity-80" /> },
    { label: t("kpiActiveDeals"), value: activeDeals.length, bg: "bg-[hsl(var(--ai-from))]", icon: <Handshake className="h-4 w-4 opacity-80" /> },
    { label: t("kpiPipeline"), value: pipelineValue, bg: "bg-green-500", icon: <TrendingUp className="h-4 w-4 opacity-80" /> },
    { label: t("kpiDaysAsClient"), value: daysAsClient, bg: "bg-[hsl(var(--ai-to))]", icon: <Clock className="h-4 w-4 opacity-80" /> },
  ]

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => router.push("/companies")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0 flex-1 basis-[240px]">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary font-bold text-lg flex-shrink-0">
              {company.name.charAt(0)}
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-bold flex items-center gap-2 min-w-0"><span className="truncate">{company.name}</span> <TourReplayButton tourId="companyDetail" /><HelpButton slug="company-detail" variant="label" className="shrink-0" /></h1>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                {company.industry && <span>{company.industry}</span>}
                <Badge variant={company.status === "active" ? "default" : "secondary"} className="text-xs">{COMPANY_STATUS_KEYS[company.status] ? t(COMPANY_STATUS_KEYS[company.status]) : company.status}</Badge>
                <MadeThrough type="company" id={company.id} />
                {/* A call in the browser is the one «Söhbət analitikası» records; it renders nothing where browser
                    calls are not on. viewer and ticketing have no voip:write — no button that is sure to 403. */}
                {isVisible("phone") && company.phone && !["viewer", "ticketing"].includes(String(role)) && (
                  <BrowserCallAction companyId={company.id} phone={company.phone} />
                )}
              </div>
            </div>
          </div>
        </div>
        {mayWrite && <RecordEditButton label={tc("edit")} hint={t("actions.editSub")} onClick={() => setEditOpen(true)} testId="company-edit-open" />}
      </div>

      {/* ── Under the title: the frequent actions as tiles («Redaktə et» stands by the title), the company's
          documents as tiles that open their tab (owner 2026-12-15, src/components/record-actions). ── */}
      {(mayDeals || mayContracts) && (
        <RecordActionBar tourId="company-actions">
          {mayDeals && (
            <ActionTile testId="company-action-deal" icon={<Handshake />} tint="orange" title={t("newDeal")} sub={t("actions.newDealSub")} onClick={() => setDealOpen(true)} />
          )}
          {mayContracts && (
            <ActionTile testId="company-action-contract" icon={<FileText />} tint="blue" title={t("actions.newContract")} sub={t("actions.newContractSub")} onClick={() => router.push(`/contracts/new?company=${encodeURIComponent(company.id)}`)} />
          )}
        </RecordActionBar>
      )}

      <RecordDocTiles title={t("actions.docsTitle")} tiles={docTiles} testId="company-docs" />

      {company.externalSource ? <PharmacySourceNote company={company} /> : null}

      {/* Мониторинг бренда: один и тот же клиент больше не заводится дважды. */}
      <CompanyMonitoringLink companyId={String(company.id)} companyName={company.name} />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" data-tour-id="company-kpi">
        <ColorStatCard label={t("kpiContacts")} value={company.contacts?.length || 0} icon={<Users className="h-4 w-4" />} hint={t("hintKpiContacts")} />
        <ColorStatCard label={t("kpiActiveDeals")} value={activeDeals.length} icon={<Handshake className="h-4 w-4" />} hint={t("hintKpiActiveDeals")} />
        <ColorStatCard label={t("kpiPipeline")} value={pipelineValue} icon={<TrendingUp className="h-4 w-4" />} hint={t("hintKpiPipeline")} />
        <ColorStatCard label={t("kpiDaysAsClient")} value={daysAsClient} icon={<Clock className="h-4 w-4" />} hint={t("hintKpiDaysAsClient")} />
      </div>

      <AdvisorRecordWidget entityType="company" entityId={company.id} orgId={orgId ? String(orgId) : undefined} />

      {/* Contact info row */}
      <div className="grid gap-3 sm:grid-cols-4">
        {isVisible("website") && (
          <Card className="border-none shadow-sm bg-card"><CardContent className="flex items-center gap-2.5 pt-4 pb-4">
            <Globe className="h-4 w-4 text-muted-foreground flex-shrink-0" />
            {company.website
              ? <a href={company.website} className="text-sm text-primary hover:underline truncate" target="_blank">{company.website.replace(/^https?:\/\//, "")}</a>
              : <span className="text-sm text-muted-foreground">—</span>}
          </CardContent></Card>
        )}
        {isVisible("phone") && (
          <Card className="border-none shadow-sm bg-card"><CardContent className="flex items-center gap-2.5 pt-4 pb-4">
            <Phone className="h-4 w-4 text-muted-foreground flex-shrink-0" /><span className="text-sm truncate">{company.phone || "—"}</span>
            {company.phone && <ClickToCallButton phone={company.phone} companyId={company.id} contactName={company.name} />}
          </CardContent></Card>
        )}
        {isVisible("email") && (
          <Card className="border-none shadow-sm bg-card"><CardContent className="flex items-center gap-2.5 pt-4 pb-4">
            <Mail className="h-4 w-4 text-muted-foreground flex-shrink-0" /><span className="text-sm truncate">{company.email || "—"}</span>
          </CardContent></Card>
        )}
        {isVisible("address") && (
          <Card className="border-none shadow-sm bg-card"><CardContent className="flex items-center gap-2.5 pt-4 pb-4">
            <MapPin className="h-4 w-4 text-muted-foreground flex-shrink-0" />
            <span className="text-sm truncate">{[company.city, company.country].filter(Boolean).join(", ") || "—"}</span>
          </CardContent></Card>
        )}
      </div>

      {/* Tabs */}
      <Tabs value={tabValue} onValueChange={(tab) => setPicked({ tab, url: urlTab })} key={urlTab ?? "default"} className="space-y-4">
        <TabsList className="bg-muted/60 p-1 h-auto flex-wrap" data-tour-id="company-tabs">
          {company.externalSource ? <TabsTrigger value="phone-orders" className="rounded-md text-sm">{tp("companyTabOrders")}</TabsTrigger> : null}
          <TabsTrigger value="overview" className="rounded-md text-sm">{t("tabOverview")} <InfoHint text={t("hintTabOverview")} size={12} className="ml-1" /></TabsTrigger>
          <TabsTrigger value="contacts" className="rounded-md text-sm">{t("tabContacts")} ({company.contacts?.length || 0}) <InfoHint text={t("hintTabContacts")} size={12} className="ml-1" /></TabsTrigger>
          <TabsTrigger value="deals" className="rounded-md text-sm">{t("tabDeals")} ({company.deals?.length || 0}) <InfoHint text={t("hintTabDeals")} size={12} className="ml-1" /></TabsTrigger>
          {companyLeads ? (
            <TabsTrigger value="leads" className="rounded-md text-sm" data-testid="company-tab-leads">{tlc("tab")} ({companyLeads.length})</TabsTrigger>
          ) : null}
          {contractsAvailable && (
            <TabsTrigger value="contracts" className="rounded-md text-sm" data-testid="company-tab-contracts">{tcc("tab")} ({contractRows?.length ?? 0})</TabsTrigger>
          )}
          <TabsTrigger value="timeline" className="rounded-md text-sm">{t("tabTimeline")} <InfoHint text={t("hintTabTimeline")} size={12} className="ml-1" /></TabsTrigger>
          <TabsTrigger value="calls" className="rounded-md text-sm" onClick={() => { if (callHistory.length === 0 && !callsLoading) loadCallHistory() }}>
            <Phone className="h-3.5 w-3.5 mr-1" /> {t("tabCalls")}
          </TabsTrigger>
          {/* Only where the company has a price profile: it was an empty tab on every other card (2026-12-27). */}
          {pricingProfile ? (
            <TabsTrigger value="pricing" className="rounded-md text-sm" data-testid="company-tab-pricing">
              <DollarSign className="h-3.5 w-3.5 mr-1" />{t("tabPricing")} <InfoHint text={t("hintTabPricing")} size={12} className="ml-1" />
            </TabsTrigger>
          ) : null}
        </TabsList>

        {/* Overview */}
        <TabsContent value="overview" className="space-y-4">
          {/* The organisation's own fields come first: they are what it keeps this card for. Without
              any, the block is there only for the person who can add the first one. */}
          {isVisible("customFields") && (
            <OwnFieldsCard
              access={ownFields} record="company" api="/api/v1/companies" recordId={company.id} values={company.customFields}
              canWrite={mayWrite} orgId={orgId ? String(orgId) : undefined} onSaved={refresh}
            />
          )}
          <CardSignatures companyId={company.id} />
          <div className="grid md:grid-cols-2 gap-4">
            <Card className="border-none shadow-sm bg-card">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("about")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {isVisible("description") && (
                  <p className="text-muted-foreground">{company.description || t("noDescription")}</p>
                )}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  {[
                    isVisible("voen") ? ["VÖEN", company.voen || "—"] : null,
                    isVisible("director") ? [tv("director"), company.director || "—"] : null,
                    // The bank only when there is one: «—» in six rows says nothing.
                    ...BANK_FIELDS.map((field) => (company[field] ? [tb(field), company[field]] : null)),
                    isVisible("address") ? [tc("address"), company.address || "—"] : null,
                    isVisible("industry") ? [tc("industry"), company.industry || "—"] : null,
                    isVisible("employeeCount") ? [tc("employees"), company.employeeCount?.toString() || "—"] : null,
                    isVisible("country") ? [tc("country"), company.country || "—"] : null,
                    isVisible("annualRevenue") ? [tc("annualRevenue"), company.annualRevenue ? `${company.annualRevenue.toLocaleString()} ₼` : "—"] : null,
                  ].filter(Boolean).map(([label, value]: any) => (
                    <div key={label}>
                      <span className="text-xs text-muted-foreground">{label}</span>
                      <p className="font-medium text-sm mt-0.5">{value}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
            <Card className="border-none shadow-sm bg-card">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("recentActivity")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(company.activities || []).slice(0, 5).map(activity => (
                  <div key={activity.id} className="flex items-center gap-2.5">
                    <span className="text-base">{ACTIVITY_ICONS[activity.type] || "📌"}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{dealChangeWords(activity) ?? (activity.subject || activity.type)}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(activity.createdAt, locale)}</p>
                    </div>
                  </div>
                ))}
                {(company.activities || []).length === 0 && (
                  <p className="text-sm text-muted-foreground">{t("noActivities")}</p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Contacts */}
        <TabsContent value="contacts">
          <CompanyPeople
            company={{ id: company.id, name: company.name }}
            contacts={company.contacts || []}
            orgId={orgId ? String(orgId) : undefined}
            onChanged={refresh}
          />
        </TabsContent>

        {/* Leads linked to this company (src/lib/leads/lead-company.ts) */}
        {companyLeads ? (
          <TabsContent value="leads">
            <CompanyLeads
              company={{ id: company.id, name: company.name }}
              leads={companyLeads}
              orgId={orgId ? String(orgId) : undefined}
              onChanged={reloadCompanyLeads}
            />
          </TabsContent>
        ) : null}

        {/* Deals */}
        <TabsContent value="deals">
          <Card className="border-none shadow-sm bg-card">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("tabDeals")} ({company.deals?.length || 0})</CardTitle>
                <Button size="sm" onClick={() => setDealOpen(true)} data-testid="company-new-deal">
                  <Plus className="h-3.5 w-3.5 mr-1.5" /> {t("newDeal")}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {(company.deals || []).map(deal => (
                  <div
                    key={deal.id}
                    className="flex items-center justify-between rounded-lg border border-border p-3 cursor-pointer hover:bg-muted/50 transition-colors"
                    onClick={() => router.push(`/deals/${deal.id}`)}
                  >
                    <div>
                      <div className="font-medium text-sm">{deal.name}</div>
                      <Badge className={`mt-1 text-xs ${stageColor(deal.stage)}`}>{stageLabel(deal.stage)}</Badge>
                    </div>
                    <div className="text-right">
                      <span className="font-semibold text-primary">
                        {Number(deal.valueAmount) > 0 ? `${Number(deal.valueAmount).toLocaleString()} ${deal.currency}` : "—"}
                      </span>
                      <p className="text-xs text-muted-foreground mt-0.5">{formatDate(deal.createdAt, locale)}</p>
                    </div>
                  </div>
                ))}
                {(company.deals || []).length === 0 && <p className="text-sm text-muted-foreground">{t("noDeals")}</p>}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Timeline */}
        {contractsAvailable && (
          <TabsContent value="contracts">
            <CompanyContracts companyId={company.id} rows={contractRows} />
          </TabsContent>
        )}

        <TabsContent value="timeline">
          <Card className="border-none shadow-sm bg-card">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-2">
                  <Activity className="h-4 w-4" /> {t("unifiedTimeline")}
                </CardTitle>
                <CompanyActivityNote companyId={company.id} orgId={orgId ? String(orgId) : undefined} onSaved={refresh} />
              </div>
            </CardHeader>
            <CardContent>
              {timelineLoading ? (
                <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
              ) : timeline.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-center">
                  <MessageSquare className="h-10 w-10 text-muted-foreground/30 mb-3" />
                  <p className="text-sm text-muted-foreground">{t("noTimeline")}</p>
                </div>
              ) : (
                <div className="relative">
                  {/* Vertical line */}
                  <div className="absolute left-[18px] top-0 bottom-0 w-px bg-zinc-200 dark:bg-zinc-700" />
                  <div className="space-y-4 pl-10">
                    {timeline.map(entry => (
                      <div key={`${entry.type}-${entry.id}`} className="relative">
                        {/* Dot */}
                        <div className="absolute -left-[29px] top-1 h-5 w-5 rounded-full bg-background border-2 border-primary/20 flex items-center justify-center">
                          <TimelineIcon type={entry.type} activityType={entry.meta?.activityType} />
                        </div>
                        <div
                          className={`rounded-lg border border-border p-3 transition-colors ${entry.type === "deal" ? "cursor-pointer hover:bg-muted/50" : ""}`}
                          onClick={() => entry.type === "deal" && router.push(`/deals/${entry.id}`)}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate">{entry.title}</p>
                              {entry.subtitle && <p className="text-xs text-muted-foreground mt-0.5">{entry.subtitle}</p>}
                            </div>
                            <span className="text-xs text-muted-foreground flex-shrink-0">
                              {formatDate(entry.date, locale)}
                            </span>
                          </div>
                          {entry.meta?.stage && (
                            <Badge className={`mt-1.5 text-xs ${stageColor(entry.meta.stage)}`}>{stageLabel(entry.meta.stage)}</Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Calls */}
        <TabsContent value="calls">
          <Card className="border-none shadow-sm bg-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("callHistory")}</CardTitle>
            </CardHeader>
            <CardContent>
              {callsLoading ? (
                <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
              ) : callHistory.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-6">{t("noCalls")}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b border-border text-left">
                      <th className="py-2 px-2 font-medium">{t("callDate")}</th>
                      <th className="py-2 px-2 font-medium">{t("callDirection")}</th>
                      <th className="py-2 px-2 font-medium">{t("callDuration")}</th>
                      <th className="py-2 px-2 font-medium">{t("callStatus")}</th>
                      <th className="py-2 px-2 font-medium">{t("callContact")}</th>
                    </tr></thead>
                    <tbody>
                      {callHistory.map((call: any) => (
                        <tr key={call.id} className="border-b border-border hover:bg-muted/50">
                          <td className="py-2 px-2 text-muted-foreground">{new Date(call.createdAt).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                          <td className="py-2 px-2"><Badge variant={call.direction === "outbound" ? "default" : "secondary"} className="text-xs">{call.direction === "outbound" ? t("callOutbound") : call.direction === "inbound" ? t("callInbound") : call.direction}</Badge></td>
                          <td className="py-2 px-2">{call.duration ? `${Math.floor(call.duration / 60)}:${String(call.duration % 60).padStart(2, "0")}` : "—"}</td>
                          <td className="py-2 px-2"><span className={`text-xs font-medium ${call.status === "completed" ? "text-green-600" : call.status === "failed" || call.status === "no-answer" ? "text-red-500" : "text-muted-foreground"}`}>{call.status}</span></td>
                          <td className="py-2 px-2 text-muted-foreground">{call.contact?.fullName || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {company.externalSource ? (
          <TabsContent value="phone-orders">
            <CompanyPhoneOrders company={company} onSaved={fetchCompany} />
          </TabsContent>
        ) : null}

        {/* Pricing */}
        <TabsContent value="pricing" className="space-y-4">
          {pricingLoading ? (
            <div className="flex items-center justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : !pricingProfile ? (
            <Card className="border-none shadow-sm bg-card">
              <CardContent className="py-12 text-center text-muted-foreground">
                {t("pricingNoData")}
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-4">
                {[
                  [t("pricingCode"), pricingProfile.companyCode],
                  [t("pricingGroup"), pricingProfile.group?.name || "—"],
                  [t("pricingMonthly"), `${pricingProfile.monthlyTotal?.toLocaleString(undefined, { maximumFractionDigits: 2 })} ₼`],
                  [t("pricingAnnual"), `${pricingProfile.annualTotal?.toLocaleString(undefined, { maximumFractionDigits: 2 })} ₼`],
                ].map(([label, value]) => (
                  <Card key={label} className="border-none shadow-sm bg-card">
                    <CardContent className="pt-5 pb-5">
                      <div className="text-xs text-muted-foreground mb-1">{label}</div>
                      <div className="text-lg font-bold">{value}</div>
                    </CardContent>
                  </Card>
                ))}
              </div>

              <Card className="border-none shadow-sm bg-card">
                <CardHeader className="pb-3"><CardTitle className="text-base">{t("pricingServices")}</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  {(pricingProfile.categories || []).map((pc: any) => {
                    const isExpanded = expandedPricingCats.has(pc.id)
                    return (
                      <div key={pc.id} className="border border-border rounded-lg">
                        <button
                          onClick={() => {
                            const next = new Set(expandedPricingCats)
                            if (next.has(pc.id)) next.delete(pc.id); else next.add(pc.id)
                            setExpandedPricingCats(next)
                          }}
                          className="w-full flex items-center justify-between p-3 hover:bg-muted/50"
                        >
                          <div className="flex items-center gap-2">
                            {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            <span className="text-sm font-medium">{pc.category?.name || "—"}</span>
                            <span className="text-xs text-muted-foreground">({pc.services?.length || 0} {t("pricingServices_count")})</span>
                          </div>
                          <span className="text-sm font-mono font-medium text-green-600">{pc.total?.toLocaleString(undefined, { maximumFractionDigits: 2 })} ₼</span>
                        </button>
                        {isExpanded && pc.services?.length > 0 && (
                          <div className="px-3 pb-3">
                            <table className="w-full text-sm">
                              <thead>
                                <tr className="text-muted-foreground text-xs">
                                  <th className="text-left pb-1">{tc("service")}</th>
                                  <th className="text-center pb-1 w-24">{tc("unit")}</th>
                                  <th className="text-center pb-1 w-16">{tc("qty")}</th>
                                  <th className="text-right pb-1 w-24">{tc("price")}</th>
                                  <th className="text-right pb-1 w-24">{tc("total")}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {pc.services.map((svc: any) => (
                                  <tr key={svc.id} className="border-t border-border">
                                    <td className="py-1.5">{svc.name}</td>
                                    <td className="py-1.5 text-center text-xs text-muted-foreground">{svc.unit}</td>
                                    <td className="py-1.5 text-center font-mono">{svc.qty}</td>
                                    <td className="py-1.5 text-right font-mono">{svc.price?.toLocaleString(undefined, { maximumFractionDigits: 2 })} ₼</td>
                                    <td className="py-1.5 text-right font-mono font-medium">{svc.total?.toLocaleString(undefined, { maximumFractionDigits: 2 })} ₼</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )
                  })}
                  {(pricingProfile.categories || []).length === 0 && (
                    <div className="text-sm text-muted-foreground text-center py-4">{t("noCategories")}</div>
                  )}
                </CardContent>
              </Card>

              {pricingSales.length > 0 && (
                <Card className="border-none shadow-sm bg-card">
                  <CardHeader className="pb-3"><CardTitle className="text-base">{t("upsells")} ({pricingSales.length})</CardTitle></CardHeader>
                  <CardContent>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-muted-foreground">
                          <th className="pb-2 pr-4">{tc("type")}</th>
                          <th className="pb-2 pr-4">{tc("name")}</th>
                          <th className="pb-2 pr-4 text-right">{tc("total")}</th>
                          <th className="pb-2 pr-4">{tc("date")}</th>
                          <th className="pb-2">{tc("status")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pricingSales.map((sale: any) => (
                          <tr key={sale.id} className="border-b border-border last:border-0">
                            <td className="py-2 pr-4">
                              <Badge className={sale.type === "recurring" ? "bg-green-100 text-green-800" : "bg-blue-100 text-blue-800"}>
                                {sale.type === "recurring" ? t("recurring") : t("oneTime")}
                              </Badge>
                            </td>
                            <td className="py-2 pr-4">{sale.name}</td>
                            <td className="py-2 pr-4 text-right font-mono font-medium">{sale.total?.toLocaleString(undefined, { maximumFractionDigits: 2 })} ₼</td>
                            <td className="py-2 pr-4 text-xs">{sale.effectiveDate ? formatDate(sale.effectiveDate, locale) : "—"}</td>
                            <td className="py-2">
                              <Badge variant="outline" className={sale.status === "active" ? "text-green-600 border-green-300" : "text-muted-foreground border-border"}>
                                {sale.status === "active" ? t("saleActive") : sale.status === "cancelled" ? t("saleCancelled") : t("saleCompleted")}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>

      <DealForm open={dealOpen} onOpenChange={setDealOpen} onSaved={() => { void refresh() }} orgId={orgId ? String(orgId) : undefined} initialData={newDealData} />

      <CompanyForm
        open={editOpen}
        onOpenChange={setEditOpen}
        onSaved={fetchCompany}
        orgId={orgId}
        initialData={{
          id: company.id, name: company.name, industry: company.industry || "",
          website: company.website || "", phone: company.phone || "", email: company.email || "",
          address: company.address || "", city: company.city || "", country: company.country || "",
          status: company.status, description: company.description || "",
          // Everything the form saves, or saving from here would clear it.
          voen: company.voen || "", director: company.director || "",
          ...Object.fromEntries(BANK_FIELDS.map((field) => [field, company[field] || ""])),
          slaPolicyId: company.slaPolicyId,
          creditLimit: company.creditLimit != null ? String(company.creditLimit) : "",
          creditCurrency: company.creditCurrency || "",
          externalSource: company.externalSource,
        }}
      />
    </div>
  )
}
