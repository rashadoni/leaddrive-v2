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
import { ArrowLeft, Cake, Lightbulb, Zap } from "lucide-react"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { OwnFieldsCard, useOwnFieldsAccess } from "@/components/custom-fields/own-fields-card"
import { Hint } from "@/components/hint"
import { HelpButton } from "@/components/help/help-button"
import { ContactCard } from "@/components/person-card/contact-card"
import { ContactEditDialog } from "@/components/person-card/contact-edit-dialog"
import { ContactExtra } from "@/components/person-card/contact-extra"
import { PersonFacts, type Fact } from "@/components/person-card/facts"
import { ActiveAlertsPanel } from "@/components/proactive/active-alerts-panel"
import { RecordEditButton } from "@/components/record-actions/record-title"
import { EnrollInSequenceDialog } from "@/components/sequences/enroll-in-sequence-dialog"
import { PersonSequenceCard } from "@/components/sequences/person-sequence-card"
import { CardSignatures } from "@/components/signatures/card-signatures"
import { useAutoTour, useTour } from "@/components/tour/tour-provider"
import { useFieldPermissions } from "@/hooks/use-field-permissions"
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
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  const [sequenceReload, setSequenceReload] = useState(0)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/contacts/${id}`, { headers: orgId ? { "x-organization-id": orgId } : {} })
      const json = await res.json()
      if (json.success) setContact(json.data)
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }, [id, orgId])
  useEffect(() => { if (id && userId) void load() }, [id, userId, load])

  if (loading) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <div className="h-40 animate-pulse rounded-2xl bg-muted" />
        <div className="h-96 animate-pulse rounded-2xl bg-muted" />
      </div>
    )
  }

  const back = <Button variant="ghost" size="sm" className="w-fit gap-1.5 px-2 text-sm" onClick={() => router.push("/contacts")}><ArrowLeft className="h-4 w-4" />{tp("head.back")}</Button>
  if (!contact) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Card><CardContent className="pt-6"><p className="text-center text-muted-foreground">{t("contactNotFound")}</p></CardContent></Card>
      </div>
    )
  }

  const seen = <T,>(field: string, value: T | null | undefined): T | null => (isVisible(field) && value ? value : null)
  const birthday = readBirthday(contact.dateOfBirth)
  const others = (contact.phones ?? []).filter((phone) => phone.trim() && phone !== contact.phone)
  const facts = (inDays: number | null, greet?: () => void): Fact[] => [
    ...(isVisible("phone") ? [...(contact.phone ? [] : [{ label: tc("phone"), value: null, add: tp("facts.addPhone") }]), { label: tp("facts.phones"), value: others.join(", ") }] : []),
    ...(isVisible("email") && !contact.email ? [{ label: tp("facts.email"), value: null, add: tp("facts.addEmail") }] : []),
    ...(isVisible("dateOfBirth") ? [{ label: tp("facts.birthday"), value: birthday ? birthdayText(birthday, locale) : null, add: tp("facts.addBirthday"), sub: inDays === null ? null : tp("bday.in", { n: inDays }), action: inDays !== null && greet ? { label: tp("step.birthday.go"), icon: <Cake aria-hidden />, hint: tp("bday.hint"), run: greet } : undefined }] : []),
    ...(isVisible("source") ? [{ label: tp("facts.source"), value: contact.source, add: tp("facts.addSource") }] : []),
    { label: tp("facts.department"), value: seen("department", contact.department) },
    { label: tp("facts.brand"), value: seen("brand", contact.brand) },
    { label: tp("facts.category"), value: contact.category && isVisible("category") ? categoryLabel(contact.category) : null },
    { label: tp("facts.tags"), value: isVisible("tags") && contact.tags?.length ? <span className="flex flex-wrap gap-1.5">{contact.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>)}</span> : null },
    { label: tp("facts.since"), value: contact.createdAt ? formatDate(contact.createdAt, locale, { day: "numeric", month: "long", year: "numeric" }) : null },
    { label: tc("status"), value: contact.isActive ? null : tp("facts.inactive") },
  ]

  return (
    <div className="flex flex-col gap-3">
      {back}
      <ContactCard
        contact={{ id: contact.id, fullName: contact.fullName, position: seen("position", contact.position), email: seen("email", contact.email), phone: seen("phone", contact.phone), phones: isVisible("phone") ? contact.phones : [], company: contact.company ?? null }}
        orgId={orgId}
        userId={userId}
        head={(
          <>
            <MadeThrough type="contact" id={contact.id} />
            <Hint text={tp("head.howHint")}><Button variant="outline" size="sm" className="h-9 gap-1.5 px-3.5 text-sm" data-testid="card-how" onClick={showTour}><Lightbulb className="h-4 w-4" />{tp("head.how")}</Button></Hint>
            <HelpButton slug="contact-detail" variant="label" />
            {mayWrite && <RecordEditButton label={tc("edit")} hint={t("actions.editSub")} onClick={() => setEditing(true)} testId="contact-edit-open" />}
          </>
        )}
        extraMore={[{ id: "sequence", label: tp("more.sequence"), sub: tp("more.sequenceSub"), icon: <Zap />, onClick: () => setEnrolling(true), testId: "contact-action-sequence" }]}
        facts={({ birthday: soon, greet }) => (
          <>
            <PersonFacts facts={facts(soon?.inDays ?? null, greet)} onAdd={mayWrite ? () => setEditing(true) : undefined} />
            {isVisible("customFields") && ownFields.fields.length > 0 && (
              <OwnFieldsCard access={ownFields} record="contact" api="/api/v1/contacts" recordId={id} values={contact.customFields} canWrite={mayWrite} orgId={orgId} onSaved={() => void load()} />
            )}
          </>
        )}
        extra={(
          <>
            {/* The sequence this contact is in and today's touch, warnings, documents to sign: each draws nothing when there is none. */}
            <PersonSequenceCard mode="entity" entityType="contact" entityId={id} reloadToken={sequenceReload} />
            <ActiveAlertsPanel entityType="contact" entityId={id} />
            <CardSignatures contactId={id} />
            <ContactExtra contactId={id} contactName={contact.fullName} orgId={orgId} open={openTab} mayAi={has("ai")} />
          </>
        )}
        onChanged={() => void load()}
      />
      {editing && <ContactEditDialog contact={contact} orgId={orgId} isEditable={isEditable} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void load() }} />}
      <EnrollInSequenceDialog open={enrolling} onClose={() => setEnrolling(false)} entityType="contact" entityIds={[id]} entityName={contact.fullName} onDone={() => setSequenceReload((n) => n + 1)} />
    </div>
  )
}
