"use client"

import { useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import {
  CalendarDays, Plus, Search, MapPin, Globe, Users, DollarSign,
  Trash2, Clock, CheckCircle, XCircle, PlayCircle, BarChart3, List,
} from "lucide-react"
import { EventForm } from "@/components/event-form"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { ColorStatCard } from "@/components/color-stat-card"
import { DidYouKnow } from "@/components/did-you-know"
import { useDebouncedValue } from "@/lib/client/use-debounced-value"
import type { EventRecord } from "@/components/events/event-types"
import { EventsReportPanel } from "@/components/events/events-report"
import { eventMoney, eventMonth } from "@/components/events/event-format"
import { formatTime } from "@/lib/format-date"
import { checkPermission, type Role } from "@/lib/permissions"
import { cn } from "@/lib/utils"

const STATUS_STYLES: Record<string, string> = {
  planned: "bg-blue-100 text-blue-700",
  registration_open: "bg-violet-100 text-violet-700",
  in_progress: "bg-amber-100 text-amber-700",
  completed: "bg-green-100 text-green-700",
  cancelled: "bg-red-100 text-red-700",
}

const PAGE = 50

export default function EventsPage() {
  const t = useTranslations("events")
  const tc = useTranslations("common")
  const locale = useLocale()
  const { data: session } = useSession()
  const router = useRouter()
  const orgId = session?.user?.organizationId
  const [events, setEvents] = useState<EventRecord[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const debouncedSearch = useDebouncedValue(search)
  const [statusFilter, setStatusFilter] = useState("")
  const [createOpen, setCreateOpen] = useState(false)
  const [deleteEvent, setDeleteEvent] = useState<EventRecord | null>(null)
  const [tab, setTab] = useState<"analytics" | "list">("list")
  const [limit, setLimit] = useState(PAGE)
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({})
  const role = session?.user?.role as Role | undefined
  // The screen does not draw a button the server would refuse.
  const canWrite = Boolean(role && checkPermission(role, "events", "write"))
  const canDelete = Boolean(role && checkPermission(role, "events", "delete"))
  const allEvents = Object.values(statusCounts).reduce((sum, count) => sum + count, 0)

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

  const fetchEvents = async () => {
    try {
      const qs = new URLSearchParams({ limit: String(limit) })
      if (debouncedSearch) qs.set("search", debouncedSearch)
      if (statusFilter) qs.set("status", statusFilter)
      const res = await fetch(`/api/v1/events?${qs}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success) {
        setEvents(json.data.events)
        setTotal(json.data.total)
        setStatusCounts(json.data.statusCounts ?? {})
      }
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }

  useEffect(() => { if (session) fetchEvents() }, [session?.user?.id, session?.user?.organizationId, debouncedSearch, statusFilter, limit])

  const handleDelete = async () => {
    if (!deleteEvent) return
    const res = await fetch(`/api/v1/events/${deleteEvent.id}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    if (!res.ok) throw new Error(t("saveFailed"))
    setDeleteEvent(null)
    fetchEvents()
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center">
            <CalendarDays className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">{t("title")} <HelpButton slug="events" variant="label" /></h1>
            <p className="text-sm text-muted-foreground">{t("totalEvents", { count: allEvents })}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Tab switcher */}
          <div data-crm-tabs="" className="flex items-center rounded-lg border border-border bg-muted/50 p-0.5">
            <button data-crm-tab="" data-state={tab === "analytics" ? "active" : "inactive"}
              onClick={() => setTab("analytics")}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                tab === "analytics" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <BarChart3 className="h-4 w-4" />
              {tc("analytics")}
            </button>
            <button data-crm-tab="" data-state={tab === "list" ? "active" : "inactive"}
              onClick={() => setTab("list")}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                tab === "list" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <List className="h-4 w-4" />
              {tc("list")}
            </button>
          </div>
          {canWrite && (
            <Button onClick={() => setCreateOpen(true)} className="gap-1.5">
              <Plus className="h-4 w-4" /> {t("newEvent")}
            </Button>
          )}
        </div>
      </div>

      <DidYouKnow page="events" className="mb-4" />

      {/* Stat cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <ColorStatCard label={t("title")} value={allEvents} icon={<CalendarDays className="h-4 w-4" />} hint={t("hintTotalEvents")} />
        <ColorStatCard label={t("statusPlanned")} value={(statusCounts.planned || 0) + (statusCounts.registration_open || 0)} icon={<PlayCircle className="h-4 w-4" />} hint={t("hintPlanned")} />
        <ColorStatCard label={t("statusCompleted")} value={statusCounts.completed || 0} icon={<CheckCircle className="h-4 w-4" />} hint={t("hintCompleted")} />
        <ColorStatCard label={t("statusCancelled")} value={statusCounts.cancelled || 0} icon={<XCircle className="h-4 w-4" />} hint={t("hintCancelled")} />
      </div>

      {tab === "analytics" ? (
        <EventsReportPanel />
      ) : (
        <>
          {/* Status filters */}
          <div className="flex gap-2 flex-wrap">
            <Button
              variant={!statusFilter ? "selected" : "outline"}
              size="sm" className="h-8 text-xs"
              onClick={() => setStatusFilter("")}
            >
              {tc("all")} ({allEvents})
            </Button>
            {Object.entries(STATUS_LABELS).map(([key, label]) => (
              <Button
                key={key}
                variant={statusFilter === key ? "selected" : "outline"}
                size="sm" className="h-8 text-xs"
                onClick={() => setStatusFilter(statusFilter === key ? "" : key)}
              >
                {label} ({statusCounts[key] || 0})
              </Button>
            ))}
          </div>

          {/* Search */}
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-9 h-9"
              placeholder={t("searchPlaceholder")}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>

          {/* Event cards */}
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[0,1,2,3].map(i => <div key={i} className="h-40 bg-muted rounded-xl animate-pulse" />)}
            </div>
          ) : events.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <CalendarDays className="h-12 w-12 mx-auto mb-3 opacity-30" />
              <p className="text-lg font-medium">{t("noEventsYet")}</p>
              <p className="text-sm">{t("createFirst")}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {events.map(event => (
                <Card
                  key={event.id}
                  className="border-none shadow-sm hover:shadow-md transition-shadow cursor-pointer"
                  onClick={() => router.push(`/events/${event.id}`)}
                >
                  <CardContent className="p-4">
                    <div className="flex items-start gap-3">
                      {/* Date block */}
                      <div className="flex-shrink-0 w-14 h-14 rounded-xl bg-primary/10 flex flex-col items-center justify-center">
                        <span className="text-xs font-medium text-primary uppercase">
                          {eventMonth(event.startDate, locale)}
                        </span>
                        <span className="text-xl font-bold text-primary leading-tight">
                          {new Date(event.startDate).getDate()}
                        </span>
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2 mb-1">
                          <h3 className="font-semibold leading-tight">{event.name}</h3>
                          <div className="flex gap-1" onClick={e => e.stopPropagation()}>
                            {canDelete && (
                              <Button variant="ghost" size="icon" className="h-7 w-7 flex-shrink-0" title={t("deleteEvent")} aria-label={t("deleteEvent")} onClick={() => setDeleteEvent(event)}>
                                <Trash2 className="h-3.5 w-3.5 text-red-500" />
                              </Button>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mb-2">
                          <Badge className={`text-xs ${STATUS_STYLES[event.status] || ""}`}>{STATUS_LABELS[event.status] || event.status}</Badge>
                          <Badge variant="outline" className="text-xs">{TYPE_LABELS[event.type] || event.type}</Badge>
                        </div>
                        {event.description && (
                          <p className="text-xs text-muted-foreground line-clamp-1 mb-2">{event.description}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          {event.location && (
                            <span className="flex items-center gap-1">
                              <MapPin className="h-3 w-3" /> {event.location}
                            </span>
                          )}
                          {event.isOnline && (
                            <span className="flex items-center gap-1">
                              <Globe className="h-3 w-3" /> {t("online")}
                            </span>
                          )}
                          <span className="flex items-center gap-1">
                            <Users className="h-3 w-3" />
                            {event.registeredCount || 0}
                            {event.maxParticipants ? ` / ${event.maxParticipants}` : ""}
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {formatTime(event.startDate, locale)}
                          </span>
                          {event.budget > 0 && (
                            <span className="flex items-center gap-1">
                              <DollarSign className="h-3 w-3" /> {eventMoney(event.budget, locale)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          {!loading && total > events.length && limit < 200 && (
            <Button variant="outline" size="sm" onClick={() => setLimit((shown) => Math.min(200, shown + PAGE))}>
              {t("showMore", { count: total - events.length })}
            </Button>
          )}
        </>
      )}

      <EventForm open={createOpen} onOpenChange={setCreateOpen} onSaved={fetchEvents} orgId={orgId} />
      <DeleteConfirmDialog
        open={!!deleteEvent}
        onOpenChange={(v) => !v && setDeleteEvent(null)}
        onConfirm={handleDelete}
        title={t("deleteEvent")}
        itemName={deleteEvent?.name}
      />
    </div>
  )
}
