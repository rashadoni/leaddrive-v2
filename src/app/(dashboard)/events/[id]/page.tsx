"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { awaitsInvitation, PARTICIPANT_ROLES, PARTICIPANT_STATUSES } from "@/lib/events/participants"
import { checkPermission, type Role } from "@/lib/permissions"
import { eventDay, eventMoment, eventMoney } from "@/components/events/event-format"
import type { EventCard } from "@/components/events/event-types"
import { InviteDialog, inviteGuests, useInviteRefusalText, useInviteResultText } from "@/components/events/invite-dialog"
import { ContactPicker, type PickedContact } from "@/components/contacts/contact-picker"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Input } from "@/components/ui/input"
import {
  ArrowLeft, Pencil, Trash2, CalendarDays, CalendarPlus, MapPin, Globe, Users,
  DollarSign, UserPlus, CheckCircle2, XCircle, TrendingUp,
  Mail, Phone, X, Send, MailCheck, MailX, Loader2, Link2, Check,
} from "lucide-react"
import { ColorStatCard } from "@/components/color-stat-card"
import { EventForm } from "@/components/event-form"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"

const STATUS_STYLES: Record<string, string> = {
  planned: "bg-blue-100 text-blue-700",
  registration_open: "bg-violet-100 text-violet-700",
  in_progress: "bg-amber-100 text-amber-700",
  completed: "bg-green-100 text-green-700",
  cancelled: "bg-red-100 text-red-700",
}

const STATUS_PIPELINE = ["planned", "registration_open", "in_progress", "completed"]

const PARTICIPANT_STATUS_STYLE: Record<string, string> = {
  invited: "bg-amber-100 text-amber-800",
  registered: "bg-blue-100 text-blue-700",
  confirmed: "bg-green-100 text-green-700",
  attended: "bg-emerald-100 text-emerald-700",
  cancelled: "bg-red-100 text-red-700",
  no_show: "bg-muted text-foreground/70",
}

const ROLE_STYLE: Record<string, string> = {
  attendee: "bg-muted text-muted-foreground",
  speaker: "bg-purple-100 text-purple-700",
  sponsor: "bg-amber-100 text-amber-700",
  organizer: "bg-blue-100 text-blue-700",
  vip: "bg-yellow-100 text-yellow-700",
}

export default function EventDetailPage() {
  const t = useTranslations("events")
  const tc = useTranslations("common")
  const locale = useLocale()
  const params = useParams()
  const router = useRouter()
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId
  const [event, setEvent] = useState<EventCard | null>(null)
  const [loading, setLoading] = useState(true)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const STATUS_LABELS: Record<string, string> = {
    planned: t("statusPlanned"),
    registration_open: t("statusRegistrationOpen"),
    in_progress: t("statusInProgress"),
    completed: t("statusCompleted"),
    cancelled: t("statusCancelled"),
  }

  const TYPE_LABELS: Record<string, string> = {
    conference: t("typeConference"),
    webinar: t("typeWebinar"),
    workshop: t("typeWorkshop"),
    meetup: t("typeMeetup"),
    exhibition: t("typeExhibition"),
    other: t("typeOther"),
  }

  const PARTICIPANT_STATUS_LABELS: Record<string, string> = {
    invited: t("pStatusInvited"),
    registered: t("pStatusRegistered"),
    confirmed: t("pStatusConfirmed"),
    attended: t("pStatusAttended"),
    cancelled: t("pStatusCancelled"),
    no_show: t("pStatusNoShow"),
  }

  const ROLE_LABELS: Record<string, string> = {
    attendee: t("roleAttendee"),
    speaker: t("roleSpeaker"),
    sponsor: t("roleSponsor"),
    organizer: t("roleOrganizer"),
    vip: t("roleVip"),
  }

  // Registration link
  const [linkCopied, setLinkCopied] = useState(false)

  // Invitations and confirmations
  const [inviteOpen, setInviteOpen] = useState(false)
  const [confirmAllOpen, setConfirmAllOpen] = useState(false)
  const [sendingTo, setSendingTo] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null)
  const inviteResultText = useInviteResultText()
  const inviteRefusalText = useInviteRefusalText()
  const role = session?.user?.role as Role | undefined
  // The page does not draw a button the server would refuse.
  const canWrite = Boolean(role && checkPermission(role, "events", "write"))
  const canDelete = Boolean(role && checkPermission(role, "events", "delete"))

  // Participant management
  const [showAddPanel, setShowAddPanel] = useState(false)
  const [addMode, setAddMode] = useState<"crm" | "manual">("crm")
  const [pName, setPName] = useState("")
  const [pEmail, setPEmail] = useState("")
  const [pPhone, setPPhone] = useState("")
  const [pRole, setPRole] = useState("attendee")
  const [addingParticipant, setAddingParticipant] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)

  const getH = () => {
    const h: Record<string, string> = { "Content-Type": "application/json" }
    if (orgId) h["x-organization-id"] = String(orgId)
    return h
  }

  const fetchEvent = async () => {
    try {
      const h: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}
      const res = await fetch(`/api/v1/events/${params.id}?_t=${Date.now()}`, {
        headers: h,
        cache: "no-store",
      })
      const json = await res.json()
      if (json.success) setEvent(json.data)
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }

  useEffect(() => { if (params.id) fetchEvent() }, [params.id, session?.user?.id, session?.user?.organizationId])

  const updateStatus = async (status: string) => {
    const res = await fetch(`/api/v1/events/${params.id}`, {
      method: "PUT",
      headers: getH(),
      body: JSON.stringify({ status }),
    }).catch(() => null)
    if (!res?.ok) setNotice({ tone: "error", text: t("saveFailed") })
    await fetchEvent()
  }

  const handleDelete = async () => {
    const res = await fetch(`/api/v1/events/${params.id}`, { method: "DELETE", headers: getH() })
    if (!res.ok) throw new Error(t("saveFailed"))
    router.push("/events")
  }

  const addGuest = async (guest: Record<string, string | undefined>): Promise<boolean> => {
    if (addingParticipant) return false
    setAddingParticipant(true)
    setAddError(null)
    try {
      const res = await fetch(`/api/v1/events/${params.id}/participants`, { method: "POST", headers: getH(), body: JSON.stringify({ ...guest, role: pRole }) })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setAddError(json?.code === "ALREADY_ON_LIST" ? t("addAlready") : json?.code === "EMAIL_INVALID" ? t("addEmailInvalid") : t("participantNotAdded"))
        return false
      }
      await fetchEvent()
      return true
    } catch {
      setAddError(t("networkError"))
      return false
    } finally {
      setAddingParticipant(false)
    }
  }

  // The picker names the person; the card gives the address and the phone.
  const addFromContact = async (picked: PickedContact | null) => {
    if (!picked) return
    const card = await fetch(`/api/v1/contacts/${encodeURIComponent(picked.id)}`, { headers: getH() }).then((res) => (res.ok ? res.json() : null)).catch(() => null)
    await addGuest({ contactId: picked.id, name: card?.data?.fullName || picked.name, email: card?.data?.email || undefined, phone: card?.data?.phone || undefined })
  }

  const addManualParticipant = async () => {
    if (!pName.trim()) return
    if (await addGuest({ name: pName, email: pEmail || undefined, phone: pPhone || undefined })) {
      setPName(""); setPEmail(""); setPPhone("")
    }
  }

  const sendInviteToOne = async (participantId: string) => {
    setSendingTo(participantId)
    setNotice(null)
    try {
      const totals = await inviteGuests(String(params.id), [participantId], {})
      setNotice({ tone: totals.sent > 0 ? "ok" : "error", text: inviteResultText(totals) })
    } catch (failure) {
      setNotice({ tone: "error", text: inviteRefusalText(failure) })
    } finally {
      setSendingTo(null)
    }
    await fetchEvent()
  }

  /** Confirms everybody waiting, part by part, and says how many letters left. */
  const confirmAll = async () => {
    let confirmed = 0
    let emailed = 0
    for (;;) {
      const res = await fetch(`/api/v1/events/${params.id}/confirm-all`, { method: "POST", headers: getH() })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        if (confirmed === 0) throw new Error(json?.code === "EVENT_OVER" ? t("confirmAllOver") : t("saveFailed"))
        break
      }
      confirmed += json.data.confirmed
      emailed += json.data.emailed
      if (json.data.remaining === 0 || json.data.confirmed === 0) break
    }
    setNotice({ tone: "ok", text: t("confirmAllResult", { confirmed, emailed }) })
    await fetchEvent()
  }

  const updateParticipantField = async (participantId: string, field: string, value: string) => {
    const res = await fetch(`/api/v1/events/${params.id}/participants`, {
      method: "PATCH",
      headers: getH(),
      body: JSON.stringify({ participantId, [field]: value }),
    }).catch(() => null)
    if (!res?.ok) setNotice({ tone: "error", text: t("saveFailed") })
    await fetchEvent()
  }

  const removeParticipant = async (participantId: string) => {
    const res = await fetch(`/api/v1/events/${params.id}/participants`, {
      method: "DELETE",
      headers: getH(),
      body: JSON.stringify({ participantId }),
    }).catch(() => null)
    if (!res?.ok) setNotice({ tone: "error", text: t("saveFailed") })
    await fetchEvent()
  }

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-8 w-48 bg-muted rounded" />
        <div className="grid grid-cols-4 gap-3">{[0,1,2,3].map(i => <div key={i} className="h-20 bg-muted rounded-xl" />)}</div>
      </div>
    )
  }

  if (!event) return <div className="text-center py-12 text-muted-foreground">{tc("noData")}</div>

  const roi = event.actualRevenue > 0 && event.actualCost > 0
    ? Math.round(((event.actualRevenue - event.actualCost) / event.actualCost) * 100) : null
  const participants = event.participants
  const attendanceMarked = participants.some((p) => p.status === "attended" || p.status === "no_show")
  const attendanceRate = attendanceMarked && event.registeredCount > 0
    ? Math.round((event.attendedCount / event.registeredCount) * 100) : null
  const waiting: string[] = participants.filter((p) => awaitsInvitation(p)).map((p) => p.id)
  const toConfirm = participants.filter((p) => p.status === "registered").length
  const lettersSent = participants.filter((p) => ["sent", "opened", "declined"].includes(p.inviteStatus)).length

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => router.push("/events")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
              <CalendarDays className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h1 className="text-xl font-bold flex items-center gap-2 min-w-0"><span className="truncate">{event.name}</span> <HelpButton slug="event-detail" variant="label" className="shrink-0" /></h1>
              <div className="flex items-center gap-2">
                <Badge className={STATUS_STYLES[event.status] || ""}>{STATUS_LABELS[event.status] || event.status}</Badge>
                <Badge variant="outline" className="text-xs">{TYPE_LABELS[event.type] || event.type}</Badge>
                {event.isOnline && <Badge variant="outline" className="text-xs"><Globe className="h-3 w-3 mr-1" /> {t("online")}</Badge>}
                {event.location && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <MapPin className="h-3 w-3" /> {event.location}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => {
            const url = `${window.location.origin}/events/${event.id}/register`
            navigator.clipboard.writeText(url)
            setLinkCopied(true)
            setTimeout(() => setLinkCopied(false), 2000)
          }}>
            {linkCopied ? <Check className="h-3.5 w-3.5 mr-1 text-green-500" /> : <Link2 className="h-3.5 w-3.5 mr-1" />}
            {linkCopied ? t("linkCopied") : t("copyLink")}
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/v1/events/${event.id}/calendar`} download="event.ics"><CalendarPlus className="h-3.5 w-3.5 mr-1" /> {t("calendarFile")}</a>
          </Button>
          {canWrite && (
            <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
              <Pencil className="h-3.5 w-3.5 mr-1" /> {tc("edit")}
            </Button>
          )}
          {canDelete && (
            <Button variant="outline" size="sm" className="text-red-500" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="h-3.5 w-3.5 mr-1" /> {tc("delete")}
            </Button>
          )}
        </div>
      </div>

      {/* Status pipeline */}
      <div className="flex gap-1">
        {STATUS_PIPELINE.map((s) => {
          const idx = STATUS_PIPELINE.indexOf(event.status)
          const isActive = s === event.status
          const isPast = STATUS_PIPELINE.indexOf(s) < idx
          return (
            <button data-crm-color-role="status" key={s} onClick={() => updateStatus(s)} disabled={!canWrite}
              className={`flex-1 py-2 text-xs font-medium rounded-lg transition-all ${
                isActive ? "bg-primary text-white shadow-md" :
                isPast ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >{STATUS_LABELS[s] || s.replace(/_/g, " ")}</button>
          )
        })}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <ColorStatCard
          label={t("signedUpTile")}
          value={event.maxParticipants ? `${event.registeredCount} / ${event.maxParticipants}` : event.registeredCount}
          icon={<Users className="h-4 w-4" />}
         
        />
        <ColorStatCard
          label={t("attended")}
          value={attendanceRate === null ? "—" : `${event.attendedCount} (${attendanceRate}%)`}
          icon={<CheckCircle2 className="h-4 w-4" />}
         
        />
        <ColorStatCard
          label={t("budget")}
          value={event.budget ? eventMoney(event.budget, locale) : "—"}
          icon={<DollarSign className="h-4 w-4" />}
         
        />
        <ColorStatCard
          label={t("revenue")}
          value={event.actualRevenue ? eventMoney(event.actualRevenue, locale) : "—"}
          icon={<TrendingUp className="h-4 w-4" />}
         
        />
      </div>

      {/* Tabs */}
      <Tabs defaultValue="general" className="space-y-4">
        <TabsList className="bg-muted/60 p-1 h-auto">
          <TabsTrigger value="general" className="rounded-md text-sm">{tc("details")}</TabsTrigger>
          <TabsTrigger value="financial" className="rounded-md text-sm">{tc("budget")}</TabsTrigger>
          <TabsTrigger value="participants" className="rounded-md text-sm">
            {t("guests")} ({event.participants?.length || 0})
          </TabsTrigger>
        </TabsList>

        {/* General tab */}
        <TabsContent value="general" className="space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <Card className="border-none shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("title")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {[
                  { label: tc("type"), value: TYPE_LABELS[event.type] || event.type },
                  { label: tc("startDate"), value: eventMoment(event.startDate, locale) },
                  { label: tc("endDate"), value: event.endDate ? eventMoment(event.endDate, locale) : "—" },
                  { label: t("location"), value: event.location || "—" },
                  { label: t("online"), value: event.isOnline ? tc("yes") : tc("no") },
                  { label: t("meetingUrl"), value: event.meetingUrl || "—" },
                  { label: tc("createdAt"), value: eventMoment(event.createdAt, locale) },
                ].map(d => (
                  <div key={d.label} className="flex justify-between text-sm">
                    <span className="text-muted-foreground">{d.label}</span>
                    <span className="font-medium truncate max-w-[60%] text-right">{d.value}</span>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border-none shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{tc("description")}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm whitespace-pre-wrap">{event.description || tc("noData")}</p>
                {event.tags?.length > 0 && (
                  <div className="flex gap-1.5 flex-wrap mt-3 pt-3 border-t">
                    {event.tags.map((tag: string) => (
                      <Badge key={tag} variant="outline" className="text-xs">{tag}</Badge>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Financial tab */}
        <TabsContent value="financial" className="space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <Card className="border-none shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{tc("cost")} & {tc("revenue")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {[
                  { key: "budget", label: tc("budget"), value: event.budget ? eventMoney(event.budget, locale) : "—" },
                  { key: "cost", label: tc("cost"), value: event.actualCost ? eventMoney(event.actualCost, locale) : "—" },
                  { key: "expectedRevenue", label: t("expectedRevenue"), value: event.expectedRevenue ? eventMoney(event.expectedRevenue, locale) : "—" },
                  { key: "actualRevenue", label: t("actualRevenue"), value: event.actualRevenue ? eventMoney(event.actualRevenue, locale) : "—" },
                ].map(f => (
                  <div key={f.key} className="flex justify-between text-sm">
                    <span className="text-muted-foreground">{f.label}</span>
                    <span className="font-medium">{f.value}</span>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border-none shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{t("kpis")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {[
                  { label: t("costPerAttendee"), value: event.attendedCount > 0 && event.actualCost > 0 ? eventMoney(Math.round(event.actualCost / event.attendedCount), locale) : "—" },
                  { label: t("revenuePerAttendee"), value: event.attendedCount > 0 && event.actualRevenue > 0 ? eventMoney(Math.round(event.actualRevenue / event.attendedCount), locale) : "—" },
                  { label: "ROI", value: roi !== null ? `${roi}%` : "—" },
                  { label: t("attendanceRate"), value: attendanceRate === null ? "—" : `${attendanceRate}%` },
                  { label: t("budgetUtilization"), value: event.budget > 0 ? `${Math.round(((event.actualCost || 0) / event.budget) * 100)}%` : "—" },
                ].map(k => (
                  <div key={k.label} className="flex justify-between text-sm">
                    <span className="text-muted-foreground">{k.label}</span>
                    <span className="font-semibold">{k.value}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
          {canWrite && !event.actualCost && !event.actualRevenue && (
            <p className="text-sm text-muted-foreground">{t("moneyHint")}</p>
          )}
        </TabsContent>

        {/* Participants tab */}
        <TabsContent value="participants" className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-3">
              <p className="text-sm text-muted-foreground">{event.participants?.length || 0} {t("participants")}</p>
              {event.participants?.length > 0 && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="flex items-center gap-1 text-green-600">
                    <MailCheck className="h-3 w-3" />
                    {t("lettersSent", { count: lettersSent })}
                  </span>
                  {waiting.length > 0 && (
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <MailX className="h-3 w-3" />
                      {t("lettersWaiting", { count: waiting.length })}
                    </span>
                  )}
                </div>
              )}
            </div>
            {canWrite && (
              <div className="flex flex-wrap gap-2">
                {toConfirm > 0 && (
                  <Button size="sm" variant="outline" className="gap-1" onClick={() => setConfirmAllOpen(true)}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> {t("confirmAll", { count: toConfirm })}
                  </Button>
                )}
                <Button size="sm" variant="outline" className="gap-1" onClick={() => setShowAddPanel(!showAddPanel)}>
                  <UserPlus className="h-3.5 w-3.5" /> {showAddPanel ? tc("close") : t("addGuest")}
                </Button>
                {event.takesRegistrations && (
                  <Button size="sm" className="gap-1" onClick={() => setInviteOpen(true)}>
                    <Send className="h-3.5 w-3.5" /> {t("sendInvitations")}
                  </Button>
                )}
              </div>
            )}
          </div>

          {notice && (
            <div role={notice.tone === "error" ? "alert" : "status"} className={`flex items-center gap-2 rounded-lg p-2.5 text-sm ${notice.tone === "error" ? "bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-200" : "bg-primary/5 text-primary"}`}>
              {notice.tone === "error" ? <XCircle className="h-4 w-4 shrink-0" /> : <MailCheck className="h-4 w-4 shrink-0" />}
              {notice.text}
              <button onClick={() => setNotice(null)} className="ml-auto" aria-label={tc("close")}><X className="h-3.5 w-3.5" /></button>
            </div>
          )}

          {/* Add error message */}
          {addError && (
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-red-50 text-red-700 text-sm">
              <XCircle className="h-4 w-4" />
              {addError}
              <button onClick={() => setAddError(null)} className="ml-auto"><X className="h-3.5 w-3.5" /></button>
            </div>
          )}

          {/* Add participant panel */}
          {showAddPanel && canWrite && (
            <Card className="border-2 border-dashed border-primary/30 shadow-sm">
              <CardContent className="p-4 space-y-3">
                {/* Mode toggle */}
                <div className="flex gap-1">
                  <Button size="sm" variant={addMode === "crm" ? "selected" : "outline"} className="h-7 text-xs" onClick={() => setAddMode("crm")}>
                    <Users className="h-3 w-3 mr-1" /> {t("fromCrmContacts")}
                  </Button>
                  <Button size="sm" variant={addMode === "manual" ? "selected" : "outline"} className="h-7 text-xs" onClick={() => setAddMode("manual")}>
                    <UserPlus className="h-3 w-3 mr-1" /> {t("manualEntry")}
                  </Button>
                </div>

                {/* Role selector */}
                <div className="flex items-center gap-2">
                  <label className="text-xs text-muted-foreground">{tc("role")}:</label>
                  <select className="h-7 border border-input rounded-md px-2 text-xs" value={pRole} onChange={e => setPRole(e.target.value)}>
                    {PARTICIPANT_ROLES.map(r => (
                      <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>
                    ))}
                  </select>
                </div>

                {addMode === "crm" ? (
                  <ContactPicker orgId={orgId} selected={null} onSelect={(contact) => void addFromContact(contact)} disabled={addingParticipant} autoFocus />
                ) : (
                  <div className="flex gap-2 items-end flex-wrap">
                    <div>
                      <label className="text-xs text-muted-foreground">{t("guestName")} *</label>
                      <Input className="h-8 w-44" value={pName} onChange={e => setPName(e.target.value)} />
                    </div>
                    <div>
                      <label className="text-xs text-muted-foreground">{tc("email")}</label>
                      <Input className="h-8 w-44" value={pEmail} onChange={e => setPEmail(e.target.value)} />
                    </div>
                    <div>
                      <label className="text-xs text-muted-foreground">{tc("phone")}</label>
                      <Input className="h-8 w-36" value={pPhone} onChange={e => setPPhone(e.target.value)} />
                    </div>
                    <Button size="sm" className="h-8" onClick={addManualParticipant} disabled={addingParticipant}>
                      {addingParticipant ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
                      {tc("add")}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Participants table */}
          {event.participants?.length > 0 ? (
            <Card className="border-none shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/40">
                      <th className="text-left p-3 font-medium text-muted-foreground">{t("guestName")}</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">{tc("contact")}</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">{tc("role")}</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">{tc("status")}</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">{t("invitationColumn")}</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">{t("date")}</th>
                      <th className="text-right p-3 font-medium text-muted-foreground">{tc("actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {participants.map((p) => (
                      <tr key={p.id} className="border-b last:border-0 hover:bg-muted/20">
                        <td className="p-3">
                          <div className="flex items-center gap-2">
                            <div className="h-7 w-7 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary">
                              {p.name?.charAt(0) || "?"}
                            </div>
                            <span className="font-medium">{p.name}</span>
                            {p.contactId
                              ? <Link href={`/contacts/${p.contactId}`} className="rounded-full border border-border px-1.5 text-[10px] text-muted-foreground hover:underline">{t("inContacts")}</Link>
                              : p.leadId && <Link href={`/leads/${p.leadId}`} className="rounded-full border border-border px-1.5 text-[10px] text-muted-foreground hover:underline">{t("inLeads")}</Link>}
                          </div>
                        </td>
                        <td className="p-3 text-muted-foreground text-xs">
                          {p.email && <span className="flex items-center gap-1"><Mail className="h-3 w-3" />{p.email}</span>}
                          {p.phone && <span className="flex items-center gap-1"><Phone className="h-3 w-3" />{p.phone}</span>}
                          {!p.email && !p.phone && "—"}
                        </td>
                        <td className="p-3">
                          <select
                            className={`text-xs font-medium border-0 rounded-full px-2 py-0.5 cursor-pointer ${ROLE_STYLE[p.role] || "bg-muted text-muted-foreground"}`}
                            value={p.role}
                            disabled={!canWrite}
                            aria-label={tc("role")}
                            onChange={e => updateParticipantField(p.id, "role", e.target.value)}
                          >
                            {PARTICIPANT_ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>)}
                          </select>
                        </td>
                        <td className="p-3">
                          <select
                            className={`text-xs font-medium border-0 rounded-full px-2 py-0.5 cursor-pointer ${PARTICIPANT_STATUS_STYLE[p.status] || ""}`}
                            value={p.status}
                            disabled={!canWrite}
                            aria-label={tc("status")}
                            onChange={e => updateParticipantField(p.id, "status", e.target.value)}
                          >
                            {PARTICIPANT_STATUSES.map(s => <option key={s} value={s}>{PARTICIPANT_STATUS_LABELS[s] || s.replace(/_/g, " ")}</option>)}
                          </select>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            {["sent", "opened", "declined"].includes(p.inviteStatus) && (
                              <span className="flex items-center gap-1 text-green-700 dark:text-green-400">
                                <MailCheck className="h-3 w-3" />{p.invitedAt ? eventDay(p.invitedAt, locale) : t("inviteSent")}
                              </span>
                            )}
                            {p.inviteStatus === "failed" && <span className="text-red-700 dark:text-red-300">{t("inviteFailed")}</span>}
                            {p.inviteStatus === "refused" && <span className="text-muted-foreground">{t("inviteRefused")}</span>}
                            {p.inviteStatus === "sending" && !awaitsInvitation(p) && <span className="text-muted-foreground">{t("inviteSending")}</span>}
                            {!p.email && <span className="text-muted-foreground">{t("noEmail")}</span>}
                            {canWrite && p.email && event.takesRegistrations && p.status === "invited" && p.inviteStatus !== "refused" && (p.inviteStatus !== "sending" || awaitsInvitation(p)) && (
                              <button
                                type="button"
                                onClick={() => sendInviteToOne(p.id)}
                                disabled={sendingTo !== null}
                                className="flex items-center gap-1 font-medium text-primary hover:underline disabled:opacity-60"
                              >
                                {sendingTo === p.id && <Loader2 className="h-3 w-3 animate-spin" />}
                                {p.inviteStatus === "not_sent" ? t("sendInvite") : t("resend")}
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="p-3 text-muted-foreground text-xs">
                          {eventDay(p.registeredAt, locale)}
                        </td>
                        <td className="p-3 text-right">
                          <div className="flex items-center gap-1 justify-end">
                            {canWrite && (
                              <Button variant="ghost" size="icon" className="h-7 w-7" title={t("removeGuest")} aria-label={t("removeGuest")}
                                onClick={() => removeParticipant(p.id)}>
                                <X className="h-3.5 w-3.5 text-red-400" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
            <div className="text-center py-12 text-muted-foreground">
              <Users className="h-10 w-10 mx-auto mb-2 opacity-30" />
              <p className="text-sm">{t("noGuests")}</p>
            </div>
          )}
        </TabsContent>
      </Tabs>

      <EventForm open={editOpen} onOpenChange={setEditOpen} onSaved={fetchEvent} orgId={orgId} initialData={event} />
      <ConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={handleDelete} title={t("deleteEvent")} itemName={event.name} />
      <ConfirmDialog
        open={confirmAllOpen}
        onOpenChange={setConfirmAllOpen}
        onConfirm={confirmAll}
        title={t("confirmAllTitle")}
        description={t("confirmAllText", { count: toConfirm })}
        confirmLabel={t("confirmAll", { count: toConfirm })}
        confirmVariant="default"
      />
      {inviteOpen && (
        <InviteDialog
          eventId={event.id}
          open
          onOpenChange={setInviteOpen}
          waiting={waiting}
          invitation={event.invitation}
          canConnectMail={Boolean(role && checkPermission(role, "settings", "write"))}
          onChanged={fetchEvent}
        />
      )}
    </div>
  )
}
