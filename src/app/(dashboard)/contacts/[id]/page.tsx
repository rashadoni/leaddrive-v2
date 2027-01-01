"use client"

/**
 * One contact. What stands on the screen — the main thing to do, the widgets, the one history — is
 * src/components/person-card (owner 2026-12-24, mock-up docs/mockups/contact-lead-cards); this page reads the contact
 * itself with the reader's field rights and gives it the edit window, the facts and what is looked at now and then.
 */
import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, AtSign, Award, Building2, Cake, CalendarDays, Globe, Lightbulb, Phone, Tag, Tags, Zap } from "lucide-react"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { OwnFieldsCard, useOwnFieldsAccess } from "@/components/custom-fields/own-fields-card"
import { HelpButton } from "@/components/help/help-button"
import { ContactCard } from "@/components/person-card/contact-card"
import { ContactEditDialog } from "@/components/person-card/contact-edit-dialog"
import { ContactExtra } from "@/components/person-card/contact-extra"
import { LeadFacts, type LeadFact } from "@/components/person-card/lead-facts"
import { ActiveAlertsPanel } from "@/components/proactive/active-alerts-panel"
import { RecordEditButton } from "@/components/record-actions/record-title"
import { EnrollInSequenceDialog } from "@/components/sequences/enroll-in-sequence-dialog"
import { PersonSequenceCard } from "@/components/sequences/person-sequence-card"
import { CardSignatures } from "@/components/signatures/card-signatures"
import { useAutoTour, useTour } from "@/components/tour/tour-provider"
import { useFieldPermissions } from "@/hooks/use-field-permissions"
import { PANEL } from "@/components/invoices/board/kit"
import { cn } from "@/lib/utils"
import { birthdayText, readBirthday } from "@/lib/contacts/birthday"
import { formatDate } from "@/lib/format-date"
import { checkPermission, type Role } from "@/lib/permissions"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { useCategoryLabel } from "@/lib/status-labels"

interface Contact {
  id: string
  fullName: string
  email?: string
  phone?: string
  phones: string[]
  position?: string
  department?: string
  dateOfBirth?: string
  source?: string
  brand?: string
  category?: string
  tags: string[]
  isActive: boolean
  portalAccessEnabled?: boolean
  createdAt?: string
  companyId?: string
  company?: { id: string; name: string }
  /** Values of the organisation's own fields; absent when hidden from this role. */
  customFields?: Record<string, unknown> | null
}

export default function ContactDetailPage() {
  const t = useTranslations("contacts")
  const tp = useTranslations("personCard")
  const tc = useTranslations("common")
  const locale = useLocale()
  const router = useRouter()
  const id = useParams().id as string
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId ? String(session.user.organizationId) : undefined
  const userId = session?.user?.id
  const role = session?.user?.role
  const mayWrite = !role || checkPermission(role as Role, "contacts", "write")
  const openTab = useSearchParams()?.get("tab") ?? null
  const { isVisible, isEditable } = useFieldPermissions("contact")
  const { has } = useOrgModules()
  const ownFields = useOwnFieldsAccess("/api/v1/contacts", orgId)
  const categoryLabel = useCategoryLabel("common", ["vip", "regular", "partner", "prospect", "inactive"])
  useAutoTour("contactDetail")
  const { startTour, resetTour } = useTour()
  const showTour = () => { resetTour("contactDetail"); setTimeout(() => startTour("contactDetail"), 50) }

  const [contact, setContact] = useState<Contact | null>(null)
  /** Not there is one thing, could not be read is another. */
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null)
  const [editing, setEditing] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  const [sequenceReload, setSequenceReload] = useState(0)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/contacts/${id}`, { headers: orgId ? { "x-organization-id": orgId } : {} })
      if (res.status === 404) { setProblem("missing"); return }
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(String(res.status))
      setContact(json.data); setProblem(null)
    } catch (err) { console.error(err); setProblem((now) => now ?? "failed") }
  }, [id, orgId])
  useEffect(() => { if (id && userId) void load() }, [id, userId, load])

  const back = <Button variant="ghost" size="sm" className="min-h-11 w-fit gap-1.5 px-2 text-sm" onClick={() => router.push("/contacts")}><ArrowLeft className="h-4 w-4" />{tp("head.back")}</Button>
  if (!contact && problem) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <section role="alert" data-testid={`contact-${problem}`} className={cn(PANEL, "flex flex-col items-center gap-4 p-8 text-center")}>
          <p className="text-muted-foreground">{problem === "missing" ? t("contactNotFound") : t("cardFailed")}</p>
          {problem === "failed" && <Button variant="outline" className="min-h-11" onClick={() => { setProblem(null); void load() }}>{tp("feed.retry")}</Button>}
        </section>
      </div>
    )
  }
  if (!contact) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <div className="h-72 animate-pulse rounded-3xl bg-muted" />
        <div className="h-72 animate-pulse rounded-[22px] bg-muted" />
      </div>
    )
  }

  const seen = <T,>(field: string, value: T | null | undefined): T | null => (isVisible(field) && value ? value : null)
  const birthday = readBirthday(contact.dateOfBirth)
  const others = (contact.phones ?? []).filter((phone) => phone.trim() && phone !== contact.phone)
  const facts = (inDays: number | null, greet?: () => void): LeadFact[] => [
    ...(isVisible("phone") ? [...(contact.phone ? [] : [{ icon: <Phone />, label: tc("phone"), value: null, add: tp("facts.addPhone") }]), { icon: <Phone />, label: tp("facts.phones"), value: others.join(", ") }] : []),
    ...(isVisible("email") && !contact.email ? [{ icon: <AtSign />, label: tp("facts.email"), value: null, add: tp("facts.addEmail") }] : []),
    ...(isVisible("dateOfBirth") ? [{ icon: <Cake />, tone: "warn" as const, label: tp("facts.birthday"), value: birthday ? birthdayText(birthday, locale) : null, add: tp("facts.addBirthday"), sub: inDays === null ? null : tp("bday.in", { n: inDays }), action: inDays !== null && greet ? { label: tp("step.birthday.go"), run: greet } : undefined }] : []),
    ...(isVisible("source") ? [{ icon: <Globe />, tone: "violet" as const, label: tp("facts.source"), value: contact.source, add: tp("facts.addSource") }] : []),
    { icon: <Building2 />, label: tp("facts.department"), value: seen("department", contact.department) },
    { icon: <Award />, label: tp("facts.brand"), value: seen("brand", contact.brand) },
    { icon: <Tag />, tone: "good", label: tp("facts.category"), value: contact.category && isVisible("category") ? categoryLabel(contact.category) : null },
    { icon: <Tags />, label: tp("facts.tags"), value: isVisible("tags") && contact.tags?.length ? <span className="flex flex-wrap gap-1.5">{contact.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>)}</span> : null },
    { icon: <CalendarDays />, tone: "teal", label: tp("facts.since"), value: contact.createdAt ? formatDate(contact.createdAt, locale, { day: "numeric", month: "long", year: "numeric" }) : null },
  ]

  return (
    <>
      <ContactCard
        back={back}
        tag={contact.isActive ? undefined : tp("facts.inactive")}
        contact={{ id: contact.id, fullName: contact.fullName, position: seen("position", contact.position), email: seen("email", contact.email), phone: seen("phone", contact.phone), phones: isVisible("phone") ? contact.phones : [], company: contact.company ?? null }}
        orgId={orgId}
        userId={userId}
        head={(
          <>
            <MadeThrough type="contact" id={contact.id} />
            <HelpButton slug="contact-detail" variant="label" />
            {mayWrite && <RecordEditButton label={tc("edit")} hint={t("actions.editSub")} onClick={() => setEditing(true)} testId="contact-edit-open" />}
          </>
        )}
        extraMore={[{ id: "sequence", label: tp("more.sequence"), sub: tp("more.sequenceSub"), icon: <Zap />, onClick: () => setEnrolling(true), testId: "contact-action-sequence" }, { id: "how", label: tp("head.how"), sub: tp("head.howHint"), icon: <Lightbulb />, onClick: showTour, testId: "card-how" }]}
        facts={({ birthday: soon, greet }) => (
          <>
            <LeadFacts facts={facts(soon?.inDays ?? null, greet)} onAdd={mayWrite ? () => setEditing(true) : undefined} />
            {isVisible("customFields") && ownFields.fields.length > 0 && (
              <OwnFieldsCard access={ownFields} record="contact" api="/api/v1/contacts" recordId={id} values={contact.customFields} canWrite={mayWrite} orgId={orgId} wall onSaved={() => void load()} />
            )}
          </>
        )}
        live={(
          <>
            {/* The sequence this contact is in and today's touch, warnings, documents to sign: each draws nothing when there is none. */}
            <PersonSequenceCard mode="entity" entityType="contact" entityId={id} reloadToken={sequenceReload} />
            <ActiveAlertsPanel entityType="contact" entityId={id} />
            <CardSignatures contactId={id} />
          </>
        )}
        extra={<ContactExtra contactId={id} contactName={contact.fullName} orgId={orgId} open={openTab} mayAi={has("ai")} />}
        onChanged={() => void load()}
      />
      {editing && <ContactEditDialog contact={contact} orgId={orgId} isEditable={isEditable} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void load() }} />}
      <EnrollInSequenceDialog open={enrolling} onClose={() => setEnrolling(false)} entityType="contact" entityIds={[id]} entityName={contact.fullName} onDone={() => setSequenceReload((n) => n + 1)} />
    </>
  )
}
