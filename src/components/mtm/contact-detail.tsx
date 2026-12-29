"use client"

import { ContactAgentsBlock } from "@/components/mtm/contact-agents-block"
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import {
  ArrowLeft,
  BriefcaseBusiness,
  CalendarPlus,
  CircleAlert,
  ClipboardList,
  Clock3,
  Copy,
  History,
  Mail,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  UserRound,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint, HintValue } from "@/components/hint"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { MtmContactEditDialog } from "@/components/mtm/contact-edit-dialog"
import { MtmContactClassPicker } from "@/components/mtm/contact-class-picker"
import { contactHistoryActionKey, contactHistoryChanges } from "@/lib/mtm/contact-history"
import { contactFieldVisibility } from "@/lib/mtm/contact-field-visibility"
import {
  contactCategoryFieldDisplayValue,
  localizedContactCategoryLabel,
  resolveContactCategory,
} from "@/lib/mtm/contact-category-editor"
import {
  MtmContactDuplicateDecisionDialog,
  MtmContactDuplicateReportDialog,
  type DuplicateChangeRequest,
} from "@/components/mtm/contact-duplicate-dialog"
import {
  MtmContactWorkplaceDialog,
  MtmContactWorkplaceEndDialog,
} from "@/components/mtm/contact-workplace-dialog"
import {
  MtmContactScoringPanel,
  type MtmBrandPotential,
  type MtmScoringAssessment,
} from "@/components/mtm/contact-scoring-panel"
import type {
  MtmEligiblePotentialVisit,
  MtmPotentialAgentOption,
} from "@/components/mtm/contact-scoring-entry-dialogs"
import { cn } from "@/lib/utils"
import { MtmClientVisitList, MtmClientVisitStrip } from "@/components/mtm/client-visit-strip"
import type { MtmClientVisitSummary } from "@/lib/mtm/client-visit-summary"
import { mtmRoutePlanPageHref } from "@/lib/mtm/route-links"
import type { MtmContactRequiredField } from "@/lib/mtm/contact-required-fields"
import {
  MtmContactDictionaryAssignmentPanel,
  type GovernedContactDictionary,
  type GovernedContactDictionaryAssignment,
} from "@/components/mtm/contact-dictionary-assignment-panel"
import { createDateFormatter, type DateFormatter } from "@/lib/format-date"

type Agent = {
  id: string
  name: string
  role: string
  status: string
}

type Workplace = {
  id: string
  jobTitle: string | null
  department: string | null
  room: string | null
  phone: string | null
  isPrimary: boolean
  startedOn: string | null
  endedOn: string | null
  source: string
  updatedAt: string
  customer: {
    id: string
    code: string | null
    name: string
    objectType: string
    category: string
    address: string | null
    city: string | null
    district: string | null
    phone: string | null
  }
}

type Assignment = {
  id: string
  role: string
  effectiveFrom: string
  effectiveTo: string | null
  source: string
  reason: string | null
  agent: Agent
}

type ChangeRequest = DuplicateChangeRequest & {
  id: string
  kind: string
  status: string
  reason: string
  submittedAt: string
  reviewedAt: string | null
  decisionComment: string | null
  requestedByAgent: {
    id: string
    name: string
  }
}

type Contact = {
  id: string
  externalCode: string | null
  firstName: string
  lastName: string
  middleName: string | null
  displayName: string
  type: string
  specialtyCode: string | null
  specialtyName: string | null
  qualificationCategory: string | null
  profile: string | null
  category: string
  status: string
  birthDate: string | null
  gender: string | null
  email: string | null
  phone: string | null
  messengerPhone: string | null
  workPhone: string | null
  homePhone: string | null
  mobilePhone: string | null
  viberPhone: string | null
  whatsappPhone: string | null
  telegramPhone: string | null
  postalCode: string | null
  addressRegion: string | null
  addressLocality: string | null
  addressDistrict: string | null
  addressStreet: string | null
  productCategory: string | null
  categoryData: Record<string, unknown>
  verificationStatus: string
  /** An agent's request brought this doctor in; no manager has decided it yet (2026-12-29). */
  pendingRequestId?: string | null
  consentStatus: string
  contactPreference: string | null
  source: string
  notes: string | null
  createdAt: string
  updatedAt: string
  duplicateOfContact: {
    id: string
    displayName: string
    status: string
  } | null
  workplaces: Workplace[]
  agentAssignments: Assignment[]
  fieldPotentials: MtmBrandPotential[]
  doctorAssessments: MtmScoringAssessment[]
  changeRequests: ChangeRequest[]
  dictionaryAssignments: GovernedContactDictionaryAssignment[]
}

type AuditEvent = {
  id: string
  action: string
  entity: string
  metadataKind: string | null
  createdAt: string
  oldData?: unknown
  newData?: unknown
  /** The office user who acted; set when they have no employee card. */
  actorName?: string | null
  agent: {
    id: string
    name: string
  } | null
}

type ApiPayload = {
  success: boolean
  error?: string
  data: {
    contact: Contact
    history: AuditEvent[]
    activeAssignments: Assignment[]
    eligibleBrandPotentialVisits: MtmEligiblePotentialVisit[]
    /** The visits on top of the card: last, open, next, the latest few. */
    visitSummary?: MtmClientVisitSummary
    longOpenMinutes?: number
    brandPotentialAgents: MtmPotentialAgentOption[]
    availableContactDictionaries: GovernedContactDictionary[]
    dictionaryAssignmentStateHash: string
    contactPolicy: {
      requiredFields: MtmContactRequiredField[]
      specialties?: string[]
      hiddenFields?: string[]
      /** The classes this tenant grades clients with (A, B, C, VIP…). */
      classes?: string[]
    }
    asOf: string
    timezone: string
    capabilities: {
      actorAgentId: string | null
      actorRole: string
      canManage: boolean
      canRequestChanges: boolean
      canRecordBrandPotential: boolean
      canReviewBrandPotential: boolean
      brandPotentialPerAgent: boolean
    }
  }
}

type DetailTab = "profile" | "workplaces" | "communication" | "categories" | "history"

// Hover hints for values whose meaning is not in their word (owner,
// 2026-10-15: «подсказок в модуле очень мало»). Written out key by key so a
// test finds every one of them.
const VERIFICATION_HINT: Record<string, string> = {
  UNVERIFIED: "hint.unverified",
  VERIFIED: "hint.verified",
  REJECTED: "hint.verificationRejected",
}
const STATUS_HINT: Record<string, string> = {
  DUPLICATE: "hint.statusDuplicate",
}
const ASSIGNMENT_ROLE_HINT: Record<string, string> = {
  PRIMARY: "hint.rolePrimary",
  SECONDARY: "hint.roleSecondary",
}
const REQUEST_STATUS_HINT: Record<string, string> = {
  SUBMITTED: "hint.requestSubmitted",
  IN_REVIEW: "hint.requestInReview",
  APPROVED: "hint.requestApproved",
  REJECTED: "hint.requestRejected",
  NEEDS_INFO: "hint.requestNeedsInfo",
}

function safeReturnHref(value: string | null): string {
  if (!value) return "/mtm/customers"
  if (value === "/mtm" || value.startsWith("/mtm?")) return value
  if (value === "/mtm/contacts" || value.startsWith("/mtm/contacts?")) return value
  if (value === "/mtm/customers" || value.startsWith("/mtm/customers?")) return value
  if (/^\/mtm\/customers\/[^/?]+(?:\?.*)?$/.test(value)) return value
  return "/mtm/customers"
}

function phoneHref(value: string): string {
  return `tel:${value.replace(/[^\d+]/g, "")}`
}

function whatsappHref(value: string): string {
  return `https://wa.me/${value.replace(/\D/g, "")}`
}

function DefinitionRow({
  label,
  value,
  hint,
}: {
  label: string
  value: React.ReactNode
  /** What the row means, under the cursor on its label. */
  hint?: string | null
}) {
  return (
    <div className="grid gap-0.5 border-b border-border py-2 last:border-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-xs font-medium text-muted-foreground"><HintValue text={hint}>{label}</HintValue></dt>
      <dd className="min-w-0 break-words text-sm">{value || "—"}</dd>
    </div>
  )
}

function StateBadge({
  children,
  tone = "neutral",
  hint,
}: {
  children: React.ReactNode
  tone?: "positive" | "warning" | "neutral"
  /** What the badge means, under the cursor. */
  hint?: string | null
}) {
  return (
    <span className={cn(
      "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
      tone === "positive" && "text-emerald-700 dark:text-emerald-300",
      tone === "warning" && "text-amber-700 dark:text-amber-300",
      tone === "neutral" && "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200",
    )}>
      <HintValue text={hint}>{children}</HintValue>
    </span>
  )
}

function SectionCard({
  title,
  description,
  action,
  children,
}: {
  title: string
  description?: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="text-base font-semibold">{title}</h2>
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  )
}

export function MtmContactDetail({ contactId }: { contactId: string }) {
  const t = useTranslations("mtmContactDetail")
  const visitWords = useTranslations("mtmClientVisits")
  const locale = useLocale()
  const searchParams = useSearchParams()
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId
  const [payload, setPayload] = useState<ApiPayload["data"] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [activeTab, setActiveTab] = useState<DetailTab>("profile")
  const [editOpen, setEditOpen] = useState(false)
  const [workplaceOpen, setWorkplaceOpen] = useState(false)
  const [workplaceEndOpen, setWorkplaceEndOpen] = useState(false)
  const [duplicateReportOpen, setDuplicateReportOpen] = useState(false)
  const [duplicateDecisionOpen, setDuplicateDecisionOpen] = useState(false)
  const [selectedDuplicateRequest, setSelectedDuplicateRequest] = useState<ChangeRequest | null>(null)
  const [selectedWorkplace, setSelectedWorkplace] = useState<Workplace | null>(null)

  const requestHeaders = useMemo<Record<string, string>>(
    () => orgId ? { "x-organization-id": String(orgId) } : {},
    [orgId],
  )
  const returnHref = safeReturnHref(searchParams.get("returnTo"))
  const dateFormatter = useMemo(
    () => createDateFormatter(locale, { dateStyle: "medium" }),
    [locale],
  )
  const dateTimeFormatter = useMemo(
    () => createDateFormatter(locale, { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  )

  // `quiet` reads the card again without the skeleton: a press in the «Agentlər» block keeps the page where it is.
  const loadContact = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    setError("")
    try {
      const response = await fetch(`/api/v1/mtm/contacts/${contactId}`, {
        headers: requestHeaders,
      })
      const result = await response.json() as ApiPayload
      if (!response.ok || !result.success) throw new Error(result.error || t("loadError"))
      setPayload(result.data)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : t("loadError"))
    } finally {
      setLoading(false)
    }
  }, [contactId, requestHeaders, t])

  useEffect(() => {
    void loadContact()
  }, [loadContact])

  if (loading) {
    return (
      <div className="space-y-4" aria-label={t("loading")}>
        <div className="h-48 animate-pulse rounded-2xl bg-muted" />
        <div className="h-12 animate-pulse rounded-xl bg-muted" />
        <div className="h-72 animate-pulse rounded-2xl bg-muted" />
      </div>
    )
  }

  if (error || !payload) {
    return (
      <div className="grid min-h-[55vh] place-items-center">
        <div className="grid max-w-md gap-4 text-center">
          <CircleAlert className="mx-auto h-10 w-10 text-destructive" />
          <div className="grid gap-1">
            <h1 className="text-xl font-semibold">{t("loadFailed")}</h1>
            <p className="text-sm text-muted-foreground">{error || t("notFound")}</p>
          </div>
          <div className="flex justify-center gap-2">
            <Button asChild variant="outline"><Link href={returnHref}>{t("back")}</Link></Button>
            <Button onClick={() => void loadContact()}><RefreshCw className="h-4 w-4" />{t("retry")}</Button>
          </div>
        </div>
      </div>
    )
  }

  const { contact, activeAssignments, capabilities, history } = payload
  // Fields the tenant switched off in MTM settings are not part of its card.
  const shows = contactFieldVisibility(payload.contactPolicy.hiddenFields)
  const showsProfession = shows("specialtyName") || shows("qualificationCategory") || shows("profile")
  const showsHomeAddress = shows("postalCode") || shows("addressRegion") || shows("addressLocality") || shows("addressDistrict") || shows("addressStreet")
  const currentWorkplaces = contact.workplaces.filter((workplace) => !workplace.endedOn)
  const historicalWorkplaces = contact.workplaces.filter((workplace) => Boolean(workplace.endedOn))
  const primaryWorkplace = currentWorkplaces.find((workplace) => workplace.isPrimary) ?? currentWorkplaces[0] ?? null
  const preferredPhone = contact.mobilePhone || contact.phone || contact.workPhone || primaryWorkplace?.phone || null
  const preferredMessenger = contact.whatsappPhone || contact.messengerPhone || contact.mobilePhone || null
  const address = [
    shows("postalCode") && contact.postalCode,
    shows("addressRegion") && contact.addressRegion,
    shows("addressLocality") && contact.addressLocality,
    shows("addressDistrict") && contact.addressDistrict,
    shows("addressStreet") && contact.addressStreet,
  ].filter(Boolean).join(", ")
  const organizationReturn = primaryWorkplace
    ? `/mtm/customers/${primaryWorkplace.customer.id}?returnTo=${encodeURIComponent("/mtm/customers")}`
    : "/mtm/customers"
  const statusTone = contact.status === "ACTIVE" ? "positive" : contact.status === "PROSPECT" ? "warning" : "neutral"
  const verificationTone = contact.verificationStatus === "VERIFIED" ? "positive" : "warning"
  const activeDuplicateRequest = contact.changeRequests.find((request) => (
    request.kind === "DUPLICATE_REPORT" && ["SUBMITTED", "IN_REVIEW"].includes(request.status)
  ))
  const assignedClientType = contact.dictionaryAssignments
    .find((assignment) => assignment.effectiveTo === null && assignment.kind === "CLIENT_TYPE")
  const clientCategory = resolveContactCategory({
    type: contact.type,
    assignedCode: assignedClientType?.entryCode,
    assignedEntry: assignedClientType?.entry,
    activeEntries: payload.availableContactDictionaries.find((dictionary) => dictionary.kind === "CLIENT_TYPE")?.entries,
  })
  const clientCategoryLabel = clientCategory.entry
    ? localizedContactCategoryLabel(clientCategory.entry.labels, locale)
    : t(`types.${contact.type}`)
  const clientCategoryFields = [...(clientCategory.entry?.fields ?? [])].sort((left, right) => left.order - right.order)
  const governedProductCategory = contact.dictionaryAssignments
    .filter((assignment) => assignment.effectiveTo === null && assignment.kind === "PRODUCT_CATEGORY" && assignment.valid && assignment.entry)
    .map((assignment) => locale.startsWith("az")
      ? assignment.entry!.labels.az
      : locale.startsWith("ru")
        ? assignment.entry!.labels.ru
        : assignment.entry!.labels.en)
    .join(", ") || null
  const hintFor = (keys: Record<string, string>, value: string) => keys[value] ? t(keys[value]) : null
  // «В маршрут»: the planner on a map, of the responsible employee, the client on the route.
  const primaryOwner = activeAssignments.find((assignment) => assignment.role === "PRIMARY") ?? activeAssignments[0]
  const planHref = primaryWorkplace
    ? mtmRoutePlanPageHref({ customerId: primaryWorkplace.customer.id, contactId: contact.id, agentId: primaryOwner?.agent.id })
    : null
  const changeHint = capabilities.canManage ? t("hint.edit") : t("hint.suggestChange")

  return (
    <div data-testid="mtm-contact-detail" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm" className="min-h-11 md:min-h-9">
          <Link href={returnHref}>
            <ArrowLeft className="h-4 w-4" />
            {t("back")}
          </Link>
        </Button>
        <span className="text-xs text-muted-foreground">
          {/* The last change «Tarixçə» names, not the row's write time: an import or a recount moved
              «Yenilənib 21 dek» while the history held only the creation of 6 Nov (audit 2026-12-28). */}
          {t("updatedAt", { date: dateTimeFormatter.format(new Date(history[0]?.createdAt ?? contact.createdAt)) })}
        </span>
      </div>

      {contact.pendingRequestId ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200" data-testid="mtm-contact-waiting">
          <span>{t("waitingBanner")}</span>
          <Link href={`/mtm/requests?kind=doctor&request=${encodeURIComponent(contact.pendingRequestId)}`} className="font-semibold underline-offset-2 hover:underline">{t("waitingOpenRequest")}</Link>
        </div>
      ) : null}

      <header className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start lg:p-5">
          <div className="grid min-w-0 gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <StateBadge tone={statusTone} hint={hintFor(STATUS_HINT, contact.status)}>{t(`statuses.${contact.status}`)}</StateBadge>
              <StateBadge>{clientCategoryLabel}</StateBadge>
              <StateBadge hint={t("hint.category")}>{t("category", { value: contact.category })}</StateBadge>
              <StateBadge tone={verificationTone} hint={hintFor(VERIFICATION_HINT, contact.verificationStatus)}>{t(`verificationStatuses.${contact.verificationStatus}`)}</StateBadge>
            </div>
            <div className="grid gap-2">
              <h1 className="max-w-4xl text-2xl font-semibold tracking-tight">{contact.displayName}</h1>
              {showsProfession ? (
                <p className="flex items-start gap-2 text-sm text-muted-foreground">
                  <Stethoscope className="mt-0.5 h-4 w-4 flex-none" />
                  <span>{[shows("specialtyName") && contact.specialtyName, shows("qualificationCategory") && contact.qualificationCategory, shows("profile") && contact.profile].filter(Boolean).join(" · ") || t("professionalMissing")}</span>
                </p>
              ) : null}
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <BriefcaseBusiness className="mt-0.5 h-4 w-4 flex-none" />
                <span>{primaryWorkplace
                  ? [primaryWorkplace.customer.name, primaryWorkplace.jobTitle, primaryWorkplace.room ? t("room", { value: primaryWorkplace.room }) : null].filter(Boolean).join(" · ")
                  : t("workplaceMissing")}</span>
              </p>
              {/* Whose client it is, beside where he works (owner, 2026-10-16, from a picture). */}
              {activeAssignments.length > 0 ? (
                <p data-testid="mtm-contact-owners" className="flex items-start gap-2 text-sm text-muted-foreground">
                  <UserRound className="mt-0.5 h-4 w-4 flex-none" />
                  <span>{[...activeAssignments].sort((left, right) => Number(right.role === "PRIMARY") - Number(left.role === "PRIMARY")).map((assignment) => assignment.agent.name).join(", ")}</span>
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 lg:max-w-sm lg:justify-end">
            {capabilities.canManage || capabilities.canRequestChanges ? (
              <Hint text={changeHint}>
                <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditOpen(true)}>
                  <Pencil className="h-4 w-4" />
                  {capabilities.canManage ? t("editContact") : t("suggestChange")}
                </Button>
              </Hint>
            ) : null}
            {preferredPhone ? (
              <Hint text={t("hint.call")}>
                <Button asChild variant="outline" className="min-h-11">
                  <a href={phoneHref(preferredPhone)}><Phone className="h-4 w-4" />{t("call")}</a>
                </Button>
              </Hint>
            ) : null}
            {contact.email ? (
              <Hint text={t("hint.email")}>
                <Button asChild variant="outline" className="min-h-11">
                  <a href={`mailto:${contact.email}`}><Mail className="h-4 w-4" />{t("emailAction")}</a>
                </Button>
              </Hint>
            ) : null}
            {preferredMessenger ? (
              <Hint text={t("hint.message")}>
                <Button asChild variant="outline" className="min-h-11">
                  <a href={whatsappHref(preferredMessenger)} target="_blank" rel="noreferrer">
                    <MessageCircle className="h-4 w-4" />{t("message")}
                  </a>
                </Button>
              </Hint>
            ) : null}
            {planHref ? (
              <Hint text={t("hint.toRoute")}>
                <Button asChild className="min-h-11">
                  <Link href={planHref} data-testid="mtm-contact-to-route">
                    <CalendarPlus className="h-4 w-4" />{visitWords("toRoute")}
                  </Link>
                </Button>
              </Hint>
            ) : null}
            <Hint text={t("hint.openTasks")}>
              <Button asChild variant="outline" className="min-h-11">
                <Link href={`/mtm/tasks?contactId=${encodeURIComponent(contact.id)}`}>
                  <ClipboardList className="h-4 w-4" />{t("openTasks")}
                </Link>
              </Button>
            </Hint>
          </div>
        </div>

        {/* Owner, 2026-10-16, from a picture: the visits on top — last, open
            now, next — where four counters (workplaces, owners, assessments,
            potentials) stood; those are in their tabs. */}
        {payload.visitSummary ? (
          <MtmClientVisitStrip kind="contact" summary={payload.visitSummary} longOpenMinutes={payload.longOpenMinutes ?? 120} timezone={payload.timezone} orgId={orgId ? String(orgId) : undefined} planHref={planHref} />
        ) : null}
      </header>

      {/* Owner 2026-12-28: which agents the doctor belongs to, on top, and the manager changes it here. */}
      <ContactAgentsBlock
        contactId={contact.id}
        assignments={activeAssignments}
        asOf={payload.asOf}
        canManage={capabilities.canManage}
        onChanged={() => loadContact(true)}
      />

      {payload.visitSummary ? (
        <MtmClientVisitList kind="contact" visits={payload.visitSummary.recent} total={payload.visitSummary.total} longOpenMinutes={payload.longOpenMinutes ?? 120} timezone={payload.timezone} />
      ) : null}

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as DetailTab)}>
        <div className="overflow-x-auto pb-1">
          <TabsList className="h-auto min-w-max justify-start p-1">
            {([
              ["profile", UserRound],
              ["workplaces", BriefcaseBusiness],
              ["communication", Phone],
              ["categories", ShieldCheck],
              ["history", History],
            ] as const).map(([tab, Icon]) => (
              <TabsTrigger key={tab} value={tab} data-testid={`mtm-contact-tab-${tab}`} className="min-h-10 gap-2 px-3">
                <Icon className="h-4 w-4" />
                {t(`tabs.${tab}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="profile">
          <div className="grid gap-4 xl:grid-cols-2">
            <SectionCard title={t("identityTitle")} description={t("identityDescription")}>
              <dl>
                {shows("externalCode") ? <DefinitionRow label={t("externalCode")} value={contact.externalCode} /> : null}
                <DefinitionRow label={t("firstName")} value={contact.firstName} />
                <DefinitionRow label={t("lastName")} value={contact.lastName} />
                {shows("middleName") ? <DefinitionRow label={t("middleName")} value={contact.middleName} /> : null}
                {shows("birthDate") ? <DefinitionRow label={t("birthDate")} value={contact.birthDate ? dateFormatter.format(new Date(contact.birthDate)) : null} /> : null}
                {shows("gender") ? <DefinitionRow label={t("gender")} value={contact.gender} /> : null}
                <DefinitionRow label={t("notes")} value={contact.notes} />
              </dl>
            </SectionCard>

            <SectionCard title={t("professionalTitle")} description={t("professionalDescription")}>
              <dl>
                <DefinitionRow label={t("contactType")} value={clientCategoryLabel} />
                {clientCategoryFields.map((field) => {
                  const value = contactCategoryFieldDisplayValue(field, contact.categoryData?.[field.key], locale)
                  const date = field.type === "DATE" && value ? new Date(value) : null
                  return (
                    <DefinitionRow
                      key={field.key}
                      label={localizedContactCategoryLabel(field.labels, locale)}
                      value={date && !Number.isNaN(date.getTime()) ? dateFormatter.format(date) : value}
                    />
                  )
                })}
                {shows("specialtyName") ? <DefinitionRow label={t("specialty")} value={contact.specialtyName} /> : null}
                {shows("specialtyCode") ? <DefinitionRow label={t("specialtyCode")} value={contact.specialtyCode} /> : null}
                {shows("qualificationCategory") ? <DefinitionRow label={t("qualification")} value={contact.qualificationCategory} /> : null}
                {shows("profile") ? <DefinitionRow label={t("profile")} value={contact.profile} /> : null}
                <DefinitionRow label={t("masterCategory")} hint={t("hint.category")} value={contact.category} />
                <DefinitionRow label={t("source")} value={contact.source && t.has(`sources.${contact.source}`) ? t(`sources.${contact.source}`) : contact.source} />
              </dl>
            </SectionCard>

            <SectionCard title={t("ownershipTitle")} description={t("ownershipDescription")}>
              {contact.agentAssignments.length ? (
                <div className="divide-y divide-border">
                  {contact.agentAssignments.map((assignment) => (
                    <article key={assignment.id} className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <div className="grid gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{assignment.agent.name}</span>
                          <StateBadge hint={hintFor(ASSIGNMENT_ROLE_HINT, assignment.role)}>{t(`assignmentRoles.${assignment.role}`)}</StateBadge>
                          {!assignment.effectiveTo ? <StateBadge tone="positive" hint={t("hint.currentAssignment")}>{t("current")}</StateBadge> : null}
                        </div>
                        <span className="text-xs text-muted-foreground">{assignment.reason || t("reasonMissing")}</span>
                      </div>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {dateFormatter.format(new Date(assignment.effectiveFrom))} — {assignment.effectiveTo ? dateFormatter.format(new Date(assignment.effectiveTo)) : t("present")}
                      </span>
                    </article>
                  ))}
                </div>
              ) : <p className="text-sm text-muted-foreground">{t("ownershipEmpty")}</p>}
            </SectionCard>

            <SectionCard
              title={t("governanceTitle")}
              description={t("governanceDescription")}
              action={capabilities.canRequestChanges && !["DUPLICATE", "MERGED"].includes(contact.status) ? (
                activeDuplicateRequest ? (
                  <StateBadge tone="warning" hint={t("hint.duplicatePending")}>{t("duplicateReportPending")}</StateBadge>
                ) : (
                  <Hint text={t("hint.reportDuplicate")}>
                    <Button type="button" variant="outline" size="sm" className="min-h-11 md:min-h-9" onClick={() => setDuplicateReportOpen(true)}>
                      <Copy className="h-4 w-4" />
                      {t("reportDuplicate")}
                    </Button>
                  </Hint>
                )
              ) : null}
            >
              <dl>
                <DefinitionRow label={t("verification")} value={<StateBadge tone={verificationTone} hint={hintFor(VERIFICATION_HINT, contact.verificationStatus)}>{t(`verificationStatuses.${contact.verificationStatus}`)}</StateBadge>} />
                <DefinitionRow label={t("consent")} hint={t("hint.consent")} value={t(`consentStatuses.${contact.consentStatus}`)} />
                <DefinitionRow label={t("preferredChannel")} value={contact.contactPreference ? t(`preferences.${contact.contactPreference}`) : null} />
                <DefinitionRow label={t("changeMode")} hint={t("hint.changeMode")} value={capabilities.canManage ? t("managerChangeMode") : capabilities.canRequestChanges ? t("requestChangeMode") : t("readOnlyMode")} />
                <DefinitionRow label={t("duplicate")} hint={t("hint.linkedDuplicate")} value={contact.duplicateOfContact
                  ? <Link className="font-medium text-primary hover:underline" href={`/mtm/contacts/${contact.duplicateOfContact.id}`}>{contact.duplicateOfContact.displayName}</Link>
                  : t("duplicateNotLinked")} />
              </dl>
            </SectionCard>
          </div>
        </TabsContent>

        <TabsContent value="workplaces">
          <div className="grid gap-4 xl:grid-cols-2">
            <SectionCard
              title={t("currentWorkplacesTitle")}
              description={t("currentWorkplacesDescription")}
              action={capabilities.canManage || capabilities.canRequestChanges ? (
                <Hint text={capabilities.canManage ? t("hint.addWorkplace") : t("hint.suggestWorkplace")}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 md:min-h-9"
                    onClick={() => {
                      setSelectedWorkplace(null)
                      setWorkplaceOpen(true)
                    }}
                  >
                    <Plus className="h-4 w-4" />
                    {capabilities.canManage ? t("addWorkplace") : t("suggestWorkplace")}
                  </Button>
                </Hint>
              ) : null}
            >
              {currentWorkplaces.length ? (
                <WorkplaceList
                  workplaces={currentWorkplaces}
                  returnHref={returnHref}
                  dateFormatter={dateFormatter}
                  t={t}
                  canChange={capabilities.canManage || capabilities.canRequestChanges}
                  byRequest={!capabilities.canManage}
                  onEdit={(workplace) => {
                    setSelectedWorkplace(workplace)
                    setWorkplaceOpen(true)
                  }}
                  onEnd={(workplace) => {
                    setSelectedWorkplace(workplace)
                    setWorkplaceEndOpen(true)
                  }}
                />
              ) : <p className="text-sm text-muted-foreground">{t("currentWorkplacesEmpty")}</p>}
            </SectionCard>
            <SectionCard title={t("workplaceHistoryTitle")} description={t("workplaceHistoryDescription")}>
              {historicalWorkplaces.length ? (
                <WorkplaceList workplaces={historicalWorkplaces} returnHref={returnHref} dateFormatter={dateFormatter} t={t} />
              ) : <p className="text-sm text-muted-foreground">{t("workplaceHistoryEmpty")}</p>}
            </SectionCard>
          </div>
        </TabsContent>

        <TabsContent value="communication">
          <div className="grid gap-4 xl:grid-cols-2">
            <SectionCard title={t("channelsTitle")} description={t("channelsDescription")}>
              <dl>
                {shows("email") ? <DefinitionRow label={t("email")} value={contact.email ? <a className="text-primary hover:underline" href={`mailto:${contact.email}`}>{contact.email}</a> : null} /> : null}
                {shows("phone") ? <DefinitionRow label={t("phone")} value={contact.phone ? <a className="text-primary hover:underline" href={phoneHref(contact.phone)}>{contact.phone}</a> : null} /> : null}
                {shows("mobilePhone") ? <DefinitionRow label={t("mobilePhone")} value={contact.mobilePhone ? <a className="text-primary hover:underline" href={phoneHref(contact.mobilePhone)}>{contact.mobilePhone}</a> : null} /> : null}
                {shows("workPhone") ? <DefinitionRow label={t("workPhone")} value={contact.workPhone ? <a className="text-primary hover:underline" href={phoneHref(contact.workPhone)}>{contact.workPhone}</a> : null} /> : null}
                {shows("homePhone") ? <DefinitionRow label={t("homePhone")} value={contact.homePhone ? <a className="text-primary hover:underline" href={phoneHref(contact.homePhone)}>{contact.homePhone}</a> : null} /> : null}
                {shows("messengerPhone") ? <DefinitionRow label={t("messengerPhone")} value={contact.messengerPhone} /> : null}
                {shows("viberPhone") ? <DefinitionRow label="Viber" value={contact.viberPhone} /> : null}
                {shows("whatsappPhone") ? <DefinitionRow label="WhatsApp" value={contact.whatsappPhone ? <a className="text-primary hover:underline" href={whatsappHref(contact.whatsappPhone)} target="_blank" rel="noreferrer">{contact.whatsappPhone}</a> : null} /> : null}
                {shows("telegramPhone") ? <DefinitionRow label="Telegram" value={contact.telegramPhone} /> : null}
              </dl>
            </SectionCard>
            {showsHomeAddress ? (
              <SectionCard title={t("homeAddressTitle")} description={t("homeAddressDescription")}>
                <div className="mb-3 flex items-start gap-2 rounded-xl bg-muted/50 p-3 text-sm">
                  <MapPin className="mt-0.5 h-4 w-4 flex-none text-muted-foreground" />
                  <span>{address || t("addressMissing")}</span>
                </div>
                <dl>
                  {shows("postalCode") ? <DefinitionRow label={t("postalCode")} value={contact.postalCode} /> : null}
                  {shows("addressRegion") ? <DefinitionRow label={t("region")} value={contact.addressRegion} /> : null}
                  {shows("addressLocality") ? <DefinitionRow label={t("locality")} value={contact.addressLocality} /> : null}
                  {shows("addressDistrict") ? <DefinitionRow label={t("district")} value={contact.addressDistrict} /> : null}
                  {shows("addressStreet") ? <DefinitionRow label={t("street")} value={contact.addressStreet} /> : null}
                </dl>
              </SectionCard>
            ) : null}
          </div>
        </TabsContent>

        <TabsContent value="categories" data-testid="mtm-contact-scoring-state">
          <div className="grid gap-5">
            <MtmContactClassPicker
              contactId={contact.id}
              value={contact.category}
              classes={payload.contactPolicy.classes}
              contactUpdatedAt={contact.updatedAt}
              canManage={capabilities.canManage}
              orgId={orgId ? String(orgId) : undefined}
              onChanged={loadContact}
            />
            <MtmContactDictionaryAssignmentPanel
              contactId={contact.id}
              contactUpdatedAt={contact.updatedAt}
              categoryData={contact.categoryData ?? {}}
              contactType={contact.type}
              stateHash={payload.dictionaryAssignmentStateHash}
              dictionaries={payload.availableContactDictionaries}
              assignments={contact.dictionaryAssignments}
              changeRequests={contact.changeRequests}
              canManage={capabilities.canManage}
              canRequestChanges={capabilities.canRequestChanges}
              orgId={orgId ? String(orgId) : undefined}
              onChanged={loadContact}
            />
            <MtmContactScoringPanel
              contactId={contact.id}
              contactType={contact.type}
              productCategory={governedProductCategory}
              qualificationCategory={contact.qualificationCategory}
              assessments={contact.doctorAssessments}
              potentials={contact.fieldPotentials}
              eligiblePotentialVisits={payload.eligibleBrandPotentialVisits}
              potentialAgents={payload.brandPotentialAgents}
              asOf={payload.asOf}
              actorAgentId={capabilities.actorAgentId}
              canAssess={capabilities.canManage}
              canRecordPotential={capabilities.canRecordBrandPotential}
              canReviewAssessment={capabilities.canManage}
              canReviewPotential={capabilities.canReviewBrandPotential}
              perAgentDimension={capabilities.brandPotentialPerAgent}
              orgId={orgId ? String(orgId) : undefined}
              onChanged={loadContact}
            />
          </div>
        </TabsContent>

        <TabsContent value="history">
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(19rem,0.8fr)]">
            <SectionCard title={t("auditTitle")} description={t("auditDescription")}>
              {history.length ? (
                <div className="divide-y divide-border">
                  {history.map((event) => (
                    <article key={event.id} className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <div className="grid gap-1" data-testid="mtm-contact-history-event">
                        <span className="font-medium">{t(`historyActions.${contactHistoryActionKey(event.action)}` as never)}</span>
                        {contactHistoryChanges(event).length > 0 ? (
                          <span className="text-sm">
                            {contactHistoryChanges(event).map((change) => {
                              const field = t(`historyFields.${change.field}` as never)
                              if (change.to === null && change.from === null) return field
                              if (change.from === null) return t("historyChangeSet", { field, to: change.to ?? "—" })
                              return t("historyChange", { field, from: change.from, to: change.to ?? "—" })
                            }).join(" · ")}
                          </span>
                        ) : null}
                        <span className="text-xs text-muted-foreground">{event.agent?.name || event.actorName || t("systemActor")}</span>
                      </div>
                      <span className="text-xs text-muted-foreground tabular-nums">{dateTimeFormatter.format(new Date(event.createdAt))}</span>
                    </article>
                  ))}
                </div>
              ) : <p className="text-sm text-muted-foreground">{t("auditEmpty")}</p>}
            </SectionCard>
            <SectionCard title={t("requestsTitle")} description={t("requestsDescription")}>
              {contact.changeRequests.length ? (
                <div className="divide-y divide-border">
                  {contact.changeRequests.map((request) => (
                    <article key={request.id} className="grid gap-2 py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{t(`requestKinds.${request.kind}`)}</span>
                        <StateBadge tone={request.status === "APPROVED" ? "positive" : request.status === "REJECTED" ? "warning" : "neutral"} hint={hintFor(REQUEST_STATUS_HINT, request.status)}>
                          {t(`requestStatuses.${request.status}`)}
                        </StateBadge>
                      </div>
                      <p className="text-sm text-muted-foreground">{request.reason}</p>
                      {request.kind === "DUPLICATE_REPORT" ? (
                        request.duplicateTarget ? (
                          <Link className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline" href={`/mtm/contacts/${request.duplicateTarget.id}`}>
                            {t("duplicateCanonicalTarget", { name: request.duplicateTarget.displayName })}
                          </Link>
                        ) : (
                          <p className="text-xs text-destructive">{t("duplicateTargetUnavailable")}</p>
                        )
                      ) : null}
                      <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                        <span>{request.requestedByAgent.name}</span>
                        <span>{dateTimeFormatter.format(new Date(request.submittedAt))}</span>
                      </div>
                      {capabilities.canManage
                        && request.kind === "DUPLICATE_REPORT"
                        && ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO"].includes(request.status)
                        ? (
                            <Hint text={t("hint.reviewDuplicate")} align="start">
                              <Button
                                type="button"
                                variant="outline"
                                className="min-h-11 justify-self-start"
                                onClick={() => {
                                  setSelectedDuplicateRequest(request)
                                  setDuplicateDecisionOpen(true)
                                }}
                              >
                                {t("reviewDuplicateReport")}
                              </Button>
                            </Hint>
                          )
                        : null}
                    </article>
                  ))}
                </div>
              ) : <p className="text-sm text-muted-foreground">{t("requestsEmpty")}</p>}
            </SectionCard>
          </div>
        </TabsContent>
      </Tabs>

      {(capabilities.canManage || capabilities.canRequestChanges) ? (
        <>
          <MtmContactEditDialog
            open={editOpen}
            onOpenChange={setEditOpen}
            contact={contact}
            canManage={capabilities.canManage}
            canRequestChanges={capabilities.canRequestChanges}
            requiredFields={payload.contactPolicy.requiredFields}
            specialties={payload.contactPolicy.specialties}
            classes={payload.contactPolicy.classes}
            hiddenFields={payload.contactPolicy.hiddenFields}
            assignedCategoryLabel={assignedClientType ? clientCategoryLabel : null}
            orgId={orgId ? String(orgId) : undefined}
            onSaved={loadContact}
          />
          <MtmContactWorkplaceDialog
            open={workplaceOpen}
            onOpenChange={setWorkplaceOpen}
            contactId={contact.id}
            contactUpdatedAt={contact.updatedAt}
            workplace={selectedWorkplace}
            canManage={capabilities.canManage}
            canRequestChanges={capabilities.canRequestChanges}
            orgId={orgId ? String(orgId) : undefined}
            onSaved={loadContact}
          />
          <MtmContactWorkplaceEndDialog
            open={workplaceEndOpen}
            onOpenChange={setWorkplaceEndOpen}
            contactId={contact.id}
            contactUpdatedAt={contact.updatedAt}
            workplace={selectedWorkplace}
            endedOn={payload.asOf.slice(0, 10)}
            canManage={capabilities.canManage}
            canRequestChanges={capabilities.canRequestChanges}
            orgId={orgId ? String(orgId) : undefined}
            onSaved={loadContact}
          />
          {capabilities.canRequestChanges ? (
            <MtmContactDuplicateReportDialog
              open={duplicateReportOpen}
              onOpenChange={setDuplicateReportOpen}
              contactId={contact.id}
              contactUpdatedAt={contact.updatedAt}
              orgId={orgId ? String(orgId) : undefined}
              onSubmitted={loadContact}
            />
          ) : null}
          {capabilities.canManage ? (
            <MtmContactDuplicateDecisionDialog
              open={duplicateDecisionOpen}
              onOpenChange={(next) => {
                setDuplicateDecisionOpen(next)
                if (!next) setSelectedDuplicateRequest(null)
              }}
              request={selectedDuplicateRequest}
              orgId={orgId ? String(orgId) : undefined}
              onDecided={loadContact}
            />
          ) : null}
        </>
      ) : null}

      <div className="sticky bottom-3 z-10 rounded-2xl border border-border bg-background/95 p-3 shadow-lg backdrop-blur md:hidden">
        <div className={cn("grid gap-2", capabilities.canManage || capabilities.canRequestChanges ? "grid-cols-4" : "grid-cols-3")}>
          {capabilities.canManage || capabilities.canRequestChanges ? (
            <Hint text={changeHint} side="top">
              <Button type="button" variant="outline" onClick={() => setEditOpen(true)}>
                <Pencil className="h-4 w-4" />
                <span className="sr-only">{capabilities.canManage ? t("editContact") : t("suggestChange")}</span>
              </Button>
            </Hint>
          ) : null}
          {preferredPhone
            ? <Hint text={t("hint.call")} side="top"><Button asChild variant="outline"><a href={phoneHref(preferredPhone)}><Phone className="h-4 w-4" /><span className="sr-only">{t("call")}</span></a></Button></Hint>
            : <Hint wrap text={t("hint.noPhone")} side="top"><Button disabled variant="outline" className="w-full" aria-label={t("call")}><Phone className="h-4 w-4" /></Button></Hint>}
          {preferredMessenger
            ? <Hint text={t("hint.message")} side="top"><Button asChild variant="outline"><a href={whatsappHref(preferredMessenger)} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" /><span className="sr-only">{t("message")}</span></a></Button></Hint>
            : <Hint wrap text={t("hint.noMessenger")} side="top"><Button disabled variant="outline" className="w-full" aria-label={t("message")}><MessageCircle className="h-4 w-4" /></Button></Hint>}
          <Hint text={primaryWorkplace ? t("hint.openWorkplace") : t("hint.openWorkplaceList")} side="top"><Button asChild><Link href={organizationReturn}><BriefcaseBusiness className="h-4 w-4" /><span className="sr-only">{t("openWorkplace")}</span></Link></Button></Hint>
        </div>
      </div>
    </div>
  )
}

function WorkplaceList({
  workplaces,
  returnHref,
  dateFormatter,
  t,
  canChange = false,
  byRequest = false,
  onEdit,
  onEnd,
}: {
  workplaces: Workplace[]
  returnHref: string
  dateFormatter: DateFormatter
  t: ReturnType<typeof useTranslations>
  canChange?: boolean
  /** The viewer changes a workplace by asking a manager, not directly. */
  byRequest?: boolean
  onEdit?: (workplace: Workplace) => void
  onEnd?: (workplace: Workplace) => void
}) {
  return (
    <div className="divide-y divide-border">
      {workplaces.map((workplace) => (
        <article key={workplace.id} className="grid gap-3 py-4 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              className="font-semibold text-primary underline-offset-4 hover:underline"
              href={`/mtm/customers/${workplace.customer.id}?returnTo=${encodeURIComponent(returnHref)}`}
            >
              {workplace.customer.name}
            </Link>
            {workplace.isPrimary ? <StateBadge tone="positive" hint={t("hint.primaryWorkplace")}>{t("primaryWorkplace")}</StateBadge> : null}
            {workplace.endedOn ? <StateBadge hint={t("hint.historicalWorkplace")}>{t("historicalWorkplace")}</StateBadge> : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {[workplace.jobTitle, workplace.department, workplace.room ? t("room", { value: workplace.room }) : null].filter(Boolean).join(" · ") || t("workplaceRoleMissing")}
          </p>
          <p className="text-sm">{workplace.customer.address || [workplace.customer.city, workplace.customer.district].filter(Boolean).join(", ") || t("workplaceAddressMissing")}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span><Clock3 className="mr-1 inline h-3.5 w-3.5" />{workplace.startedOn ? dateFormatter.format(new Date(workplace.startedOn)) : t("dateMissing")} — {workplace.endedOn ? dateFormatter.format(new Date(workplace.endedOn)) : t("present")}</span>
            <span>{t("workplaceSource", { value: workplace.source })}</span>
          </div>
          {canChange && !workplace.endedOn ? (
            <div className="flex flex-wrap gap-2">
              <Hint text={byRequest ? t("hint.editWorkplaceRequest") : t("hint.editWorkplace")}>
                <Button type="button" variant="outline" size="sm" className="min-h-11 md:min-h-9" onClick={() => onEdit?.(workplace)}>
                  <Pencil className="h-4 w-4" />
                  {t("editWorkplace")}
                </Button>
              </Hint>
              <Hint text={byRequest ? t("hint.endWorkplaceRequest") : t("hint.endWorkplace")}>
                <Button type="button" variant="ghost" size="sm" className="min-h-11 text-muted-foreground md:min-h-9" onClick={() => onEnd?.(workplace)}>
                  <Clock3 className="h-4 w-4" />
                  {t("endWorkplace")}
                </Button>
              </Hint>
            </div>
          ) : null}
        </article>
      ))}
    </div>
  )
}
