"use client"

/**
 * The card of a company (owner 2026-12-28, the look of the task, quote and campaign cards): a dark band that says how
 * things stand and what to do now, how to reach the company, and its people, deals, contracts and history in tabs.
 * What the band says and offers — src/components/companies/card/model.ts.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { ArrowLeft } from "lucide-react"
import { AdvisorRecordWidget } from "@/components/ai/advisor-record-widget"
import { CompanyForm } from "@/components/company-form"
import { CompanyAbout, CompanyCalls, CompanyDeals, CompanyHistory, CompanyReach, type AboutCompany, type CardCall } from "@/components/companies/card/company-blocks"
import { CompanyHero } from "@/components/companies/card/company-hero"
import { CompanyPricing } from "@/components/companies/card/company-pricing"
import { bandActs, companyGroup, isOpenDeal, lastTouch, type CardDeal, type CompanyAct, type TimelineEntry } from "@/components/companies/card/model"
import { CompanyLeads, useCompanyLeads } from "@/components/companies/company-leads"
import { CompanyPeople, type CompanyPerson } from "@/components/companies/company-people"
import { CompanyContracts, useCompanyContracts } from "@/components/contracts/company-contracts"
import { OwnFieldsCard, useOwnFieldsAccess } from "@/components/custom-fields/own-fields-card"
import { DealForm } from "@/components/deal-form"
import { HelpButton } from "@/components/help/help-button"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { CompanyPhoneOrders, PharmacySourceNote } from "@/components/pharmacy-orders/company-phone-orders"
import { RecordEditButton } from "@/components/record-actions/record-title"
import { CardSignatures } from "@/components/signatures/card-signatures"
import { CompanyMonitoringLink } from "@/components/social/company-monitoring-link"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useFieldPermissions } from "@/hooks/use-field-permissions"
import { BANK_FIELDS } from "@/lib/companies/bank-requisites"
import { isContractLive } from "@/lib/contract-lifecycle/list-stats"
import { checkPermission, type Module, type Role } from "@/lib/permissions"
import { useOrgDefaultCurrency } from "@/lib/use-org-default-currency"

interface CompanyDetail extends AboutCompany {
  id: string
  name: string
  website: string | null
  phone: string | null
  email: string | null
  city: string | null
  slaPolicyId: string | null
  managerId: string | null
  /** Set on a pharmacy from Zeytun's 1C list: 1C owns its name, address, city and phone. */
  externalSource: string | null
  externalSyncedAt: string | null
  externalRemovedAt: string | null
  /** Values of the organisation's own fields; absent when hidden from this role. */
  customFields?: Record<string, unknown> | null
  createdAt: string
  contacts?: CompanyPerson[]
  deals?: CardDeal[]
}

/** The tabs a link may open by name («?tab=contacts»); «contracts» also needs the module. */
const LINKABLE_TABS = ["contacts", "deals", "leads", "timeline"]

/** The company's status and category in the reader's words, not the stored code (audit 2026-12-03). */
const COMPANY_STATUS_KEYS: Record<string, string> = { active: "statusActive", prospect: "statusProspect", inactive: "statusInactive" }
const CATEGORY_KEYS: Record<string, string> = { client: "categoryClient", partner: "categoryPartner", prospect: "categoryProspect", inactive: "categoryInactive" }

const TAB = "min-h-11 gap-1.5 rounded-xl px-3.5 text-[15px] font-semibold max-[480px]:px-2.5"

export default function CompanyDetailPage() {
  const params = useParams()
  const id = String(params.id)
  const router = useRouter()
  // «?tab=contracts» — the link from a contract to its company opens the «Договоры» tab
  const askedTab = useSearchParams()?.get("tab") ?? null
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId ? String(session.user.organizationId) : undefined
  const role = session?.user?.role as Role | undefined
  const t = useTranslations("companies")
  const tc = useTranslations("common")
  const tp = useTranslations("pharmacyPhoneOrders")
  const tcc = useTranslations("companyContracts")
  const tlc = useTranslations("leadCompany")
  useAutoTour("companyDetail")

  const { rows: contractRows, available: contractsAvailable } = useCompanyContracts(id)
  const { leads, reload: reloadLeads } = useCompanyLeads(id, orgId)
  const { isVisible } = useFieldPermissions("company")
  const ownFields = useOwnFieldsAccess("/api/v1/companies", orgId)
  const orgCurrency = useOrgDefaultCurrency()

  const [company, setCompany] = useState<CompanyDetail | null>(null)
  const [loaded, setLoaded] = useState<"reading" | "ready" | "missing" | "failed">("reading")
  const [timeline, setTimeline] = useState<TimelineEntry[] | null>(null)
  const [timelineFailed, setTimelineFailed] = useState(false)
  const [calls, setCalls] = useState<CardCall[] | null>(null)
  const [callsProblem, setCallsProblem] = useState<"failed" | "closed" | null>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the profile comes as the pricing API builds it
  const [pricing, setPricing] = useState<{ profile: any; sales: any[] } | null>(null)
  const [open, setOpen] = useState<"edit" | "deal" | "person" | "note" | null>(null)
  // The tab picked on the page; it counts only while the address asks for the same tab it was picked under.
  const [picked, setPicked] = useState<{ tab: string; url: string | null } | null>(null)

  const readCompany = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/companies/${id}`, { headers: orgId ? { "x-organization-id": orgId } : {} })
      const json = await res.json().catch(() => null)
      if (json?.success && json.data) { setCompany(json.data); setLoaded("ready") }
      else setLoaded(res.status === 404 ? "missing" : "failed")
    } catch { setLoaded("failed") }
  }, [id, orgId])

  const readTimeline = useCallback(async () => {
    if (!orgId) return
    try {
      const res = await fetch(`/api/v1/companies/${id}/timeline`, { headers: { "x-organization-id": orgId } })
      const json = await res.json()
      if (!json.success) throw new Error("timeline")
      setTimeline(json.data.timeline)
      setTimelineFailed(false)
    } catch { setTimelineFailed(true) }
  }, [id, orgId])

  const readPricing = useCallback(async () => {
    if (!orgId) return
    try {
      const headers = { "x-organization-id": orgId }
      const json = await (await fetch(`/api/v1/pricing/profiles?companyId=${id}&all=true`, { headers })).json()
      const profile = json.success ? json.data.profiles?.[0] : null
      if (!profile) { setPricing(null); return }
      setPricing({ profile, sales: [] })
      const sold = await (await fetch(`/api/v1/pricing/additional-sales?profileId=${profile.id}`, { headers })).json()
      if (sold.success) setPricing({ profile, sales: sold.data.sales || [] })
    } catch { /* the tab is there only for the few companies that have a profile */ }
  }, [id, orgId])

  const readCalls = async () => {
    setCallsProblem(null)
    try {
      const res = await fetch(`/api/v1/calls?companyId=${id}&limit=20`)
      // No telephony in the company, or not for this role: trying again would not help.
      if (res.status === 403) { setCallsProblem("closed"); return }
      const json = await res.json()
      if (!json.success) throw new Error("calls")
      setCalls(json.data || [])
    } catch { setCallsProblem("failed") }
  }

  useEffect(() => { void readCompany() }, [readCompany, session?.user?.id])
  useEffect(() => { void readTimeline(); void readPricing() }, [readTimeline, readPricing])

  // A new deal from this page is this company's. One object for as long as the
  // company is the same: the form starts over whenever its initial data changes.
  const companyId = company?.id, companyName = company?.name
  const newDealData = useMemo(() => (companyId ? { companyId, company: { id: companyId, name: companyName } } : undefined), [companyId, companyName])
  // The same for the company's own form: a history that arrives while it is open must not wipe what was typed.
  const editData = useMemo(() => company && {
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
  }, [company])

  const back = <Button variant="ghost" className="h-11 rounded-xl px-3" onClick={() => router.push("/companies")}><ArrowLeft className="mr-2 h-4 w-4" />{t("card.back")}</Button>
  if (!company) {
    if (loaded === "reading") return <div className="mx-auto w-full max-w-[1400px] py-4"><div className="mt-14 h-64 animate-pulse rounded-3xl bg-muted motion-reduce:animate-none" /></div>
    return (
      <div className="mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid={`company-${loaded}`}>
        {back}
        <p className="py-10 text-center text-muted-foreground">{loaded === "missing" ? t("companyNotFound") : t("card.failed")}</p>
        {loaded === "failed" && <div className="text-center"><Button variant="outline" className="h-11" onClick={() => void readCompany()}>{t("card.retry")}</Button></div>}
      </div>
    )
  }

  const may = (module: Module) => Boolean(role && checkPermission(role, module, "write"))
  const mayWrite = !role || may("companies")
  const mayDeals = may("deals"), mayPeople = may("contacts"), mayContracts = contractsAvailable && may("contracts")
  const contacts = company.contacts ?? [], deals = company.deals ?? []
  const openDeals = deals.filter(isOpenDeal)
  const live = contractRows?.filter(isContractLive).length ?? 0
  const last = timeline ? lastTouch(timeline) : undefined
  const group = companyGroup({ ...company, contacts, deals }, { liveContracts: contractsAvailable ? live : 0, lastTouch: last ?? null })
  const acts = bandActs(group, { deal: mayDeals, contract: mayContracts, person: mayPeople, record: mayWrite })

  const urlTab = askedTab && LINKABLE_TABS.includes(askedTab) ? askedTab : askedTab === "contracts" && contractsAvailable ? "contracts" : null
  const wanted = picked && picked.url === urlTab ? picked.tab : urlTab ?? (company.externalSource ? "phone-orders" : "overview")
  // Leads are read apart: until they are here, or where they are not allowed, the link to them opens the overview.
  const tab = wanted === "leads" && !leads ? "overview" : wanted
  const pickTab = (next: string) => {
    setPicked({ tab: next, url: urlTab })
    if (next === "calls" && !calls) void readCalls()
  }
  const showTab = (next: string) => {
    pickTab(next)
    requestAnimationFrame(() => document.querySelector('[data-tour-id="company-tabs"]')?.scrollIntoView?.({ behavior: "smooth", block: "start" }))
  }
  const act = (what: CompanyAct) => {
    if (what === "deal") setOpen("deal")
    else if (what === "contract") router.push(`/contracts/new?company=${encodeURIComponent(company.id)}`)
    else if (what === "deals") showTab("deals")
    else if (what === "person") { showTab("contacts"); setOpen("person") }
    else { showTab("timeline"); setOpen("note") }
  }
  const only = (what: typeof open) => (now: boolean) => setOpen(now ? what : null)
  /** Contacts and deals changed from this page show in the history too. */
  const refresh = async () => { await Promise.all([readCompany(), readTimeline()]) }

  const status = COMPANY_STATUS_KEYS[company.status] ? t(COMPANY_STATUS_KEYS[company.status]) : company.status
  const category = CATEGORY_KEYS[company.category] ? t(CATEGORY_KEYS[company.category]) : null
  const history = { companyId: company.id, orgId, timeline, failed: timelineFailed, deals, mayRecord: mayWrite, noteOpen: open === "note", onNoteOpen: only("note"), onSaved: refresh, onRetry: () => void readTimeline() }
  const count = (n: number) => <span className="rounded-full bg-foreground/10 px-1.5 text-[13px] tabular-nums">{n}</span>

  // The organisation's own fields come first: they are what it keeps this card for. Without any, the block is
  // last, and only for the person who can add the first one.
  const ownCard = isVisible("customFields") && (
    <OwnFieldsCard access={ownFields} record="company" api="/api/v1/companies" recordId={company.id} values={company.customFields} canWrite={mayWrite} orgId={orgId} wall onSaved={refresh} />
  )

  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="company-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">{back}<MadeThrough type="company" id={company.id} /><TourReplayButton tourId="companyDetail" className="min-h-11" /></div>
        <div className="flex flex-wrap items-center gap-2">
          <HelpButton slug="company-detail" variant="label" className="max-[640px]:h-11 max-[640px]:!rounded-xl max-[640px]:px-3 max-[640px]:[&_svg]:mr-1" />
          {mayWrite && <RecordEditButton label={tc("edit")} hint={t("actions.editSub")} onClick={() => setOpen("edit")} testId="company-edit-open" className="h-11 rounded-xl" />}
        </div>
      </div>

      <CompanyHero
        name={company.name} about={[isVisible("industry") && company.industry, category, company.status !== "active" && company.status !== company.category && status].filter(Boolean).join(" · ")}
        group={group} acts={acts} deals={deals} contacts={contacts.length} contracts={contractsAvailable ? live : null} last={last} createdAt={company.createdAt} onAct={act}
      />
      <CompanyReach company={company} isVisible={isVisible} mayCall={!["viewer", "ticketing"].includes(String(role))} onEdit={mayWrite ? () => setOpen("edit") : null} />
      {company.externalSource ? <PharmacySourceNote company={company} /> : null}

      <Tabs value={tab} onValueChange={pickTab}>
        <TabsList className="justify-start gap-1 rounded-2xl p-1.5" data-tour-id="company-tabs">
          {company.externalSource ? <TabsTrigger value="phone-orders" className={TAB}>{tp("companyTabOrders")}</TabsTrigger> : null}
          <TabsTrigger value="overview" className={TAB} data-testid="company-tab-overview">{t("tabOverview")}</TabsTrigger>
          <TabsTrigger value="contacts" className={TAB} data-testid="company-tab-contacts">{t("tabContacts")} {count(contacts.length)}</TabsTrigger>
          <TabsTrigger value="deals" className={TAB} data-testid="company-tab-deals">{t("tabDeals")} {count(deals.length)}</TabsTrigger>
          {leads ? <TabsTrigger value="leads" className={TAB} data-testid="company-tab-leads">{tlc("tab")} {count(leads.length)}</TabsTrigger> : null}
          {contractsAvailable ? <TabsTrigger value="contracts" className={TAB} data-testid="company-tab-contracts">{tcc("tab")} {count(contractRows?.length ?? 0)}</TabsTrigger> : null}
          <TabsTrigger value="timeline" className={TAB} data-testid="company-tab-timeline">{t("card.history")}</TabsTrigger>
          <TabsTrigger value="calls" className={TAB} data-testid="company-tab-calls">{t("tabCalls")}</TabsTrigger>
          {/* Only where the company has a price profile: it was an empty tab on every other card (2026-12-27). */}
          {pricing ? <TabsTrigger value="pricing" className={TAB} data-testid="company-tab-pricing">{t("tabPricing")}</TabsTrigger> : null}
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          <div className="grid items-start gap-4 @[860px]:grid-cols-[minmax(0,1fr)_minmax(0,330px)] @[1100px]:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
            <div className="grid min-w-0 gap-4">
              {ownFields.fields.length > 0 && ownCard}
              {openDeals.length > 0 && <CompanyDeals title={t("card.openTitle")} deals={openDeals.slice(0, 5)} onNew={null} testId="company-open-deals" side={openDeals.length > 5 ? <button type="button" onClick={() => showTab("deals")} className="min-h-11 font-semibold text-primary hover:underline">{t("card.showAll")}</button> : <span />} />}
              <CompanyHistory {...history} first={5} onAll={() => showTab("timeline")} />
              <CardSignatures companyId={company.id} />
              {ownFields.fields.length === 0 && ownCard}
            </div>
            <div className="grid min-w-0 gap-4">
              <CompanyAbout company={company} status={status} category={category} currency={orgCurrency} mayWrite={mayWrite} isVisible={isVisible} />
              <AdvisorRecordWidget entityType="company" entityId={company.id} orgId={orgId} />
              <CompanyMonitoringLink companyId={company.id} companyName={company.name} />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="contacts" className="mt-4">
          <CompanyPeople company={{ id: company.id, name: company.name }} contacts={contacts} orgId={orgId} onChanged={refresh} mayEdit={mayPeople} adding={open === "person"} onAdding={only("person")} />
        </TabsContent>

        {/* Leads linked to this company (src/lib/leads/lead-company.ts) */}
        {leads ? (
          <TabsContent value="leads" className="mt-4">
            <CompanyLeads company={{ id: company.id, name: company.name }} leads={leads} orgId={orgId} onChanged={reloadLeads} />
          </TabsContent>
        ) : null}

        <TabsContent value="deals" className="mt-4">
          <CompanyDeals title={t("tabDeals")} deals={deals} onNew={mayDeals ? () => setOpen("deal") : null} testId="company-deals" />
        </TabsContent>

        {contractsAvailable ? <TabsContent value="contracts" className="mt-4"><CompanyContracts companyId={company.id} rows={contractRows} /></TabsContent> : null}
        <TabsContent value="timeline" className="mt-4"><CompanyHistory {...history} /></TabsContent>
        <TabsContent value="calls" className="mt-4"><CompanyCalls calls={calls} problem={callsProblem} onRetry={() => void readCalls()} /></TabsContent>
        {company.externalSource ? <TabsContent value="phone-orders" className="mt-4"><CompanyPhoneOrders company={company} onSaved={() => void readCompany()} /></TabsContent> : null}
        {pricing ? <TabsContent value="pricing" className="mt-4"><CompanyPricing profile={pricing.profile} sales={pricing.sales} /></TabsContent> : null}
      </Tabs>

      <DealForm open={open === "deal"} onOpenChange={only("deal")} onSaved={() => { void refresh() }} orgId={orgId} initialData={newDealData} />
      <CompanyForm open={open === "edit"} onOpenChange={only("edit")} onSaved={() => { void readCompany() }} orgId={orgId} initialData={editData ?? undefined} />
    </div>
  )
}
