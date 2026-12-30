"use client"

import { MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_ENTITY, MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_URL, MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_KIND } from "@/lib/mtm/attendance-installation-notification"
import { MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY, MTM_ATTENDANCE_RISK_NOTIFICATION_URL, MTM_ATTENDANCE_RISK_NOTIFICATION_KIND } from "@/lib/mtm/attendance-risk-notification"


import { PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY, PERSONNEL_CERTIFICATE_NOTIFICATION_KIND, PERSONNEL_CERTIFICATE_NOTIFICATION_URL, PERSONNEL_DEADLINE_NOTIFICATION_ENTITY, PERSONNEL_DEADLINE_NOTIFICATION_KIND, PERSONNEL_DEADLINE_NOTIFICATION_URL, PERSONNEL_FILE_NOTIFICATION_ENTITY, PERSONNEL_FILE_NOTIFICATION_KIND, PERSONNEL_HIRING_NOTIFICATION_ENTITY, PERSONNEL_HIRING_NOTIFICATION_KIND, personnelFileNotificationUrl, personnelHiringNotificationUrl } from "@/lib/mtm/personnel-notices"
import { ATTENDANCE_EXPLANATION_NOTIFICATION_ENTITY, ATTENDANCE_EXPLANATION_NOTIFICATION_KIND, ATTENDANCE_EXPLANATION_NOTIFICATION_URL } from "@/lib/mtm/attendance-explanation-notification"
import { MTM_ATTENDANCE_REQUEST_NOTIFICATION_ENTITY, MTM_ATTENDANCE_REQUEST_NOTIFICATION_URL, MTM_ATTENDANCE_REQUEST_NOTIFICATION_KIND } from "@/lib/mtm/attendance-request-notification"


import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { Bell, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { readJsonSafely } from "@/lib/http/read-json-safely"
import { useShellRefresh } from "@/components/shell-events-provider"
import { calledInDiscussion } from "@/lib/discussions/model"
import { deriveSection } from "@/lib/notifications/taxonomy"
import { onNotificationPreferencesChanged } from "@/lib/notifications/preferences-changed"
import {
  MTM_LOCATION_REQUEST_NOTIFICATION_ENTITY,
  MTM_LOCATION_REQUEST_NOTIFICATION_KIND,
  MTM_LOCATION_REQUEST_NOTIFICATION_URL,
  MTM_LOCATION_REQUEST_TOAST_MS,
} from "@/lib/mtm/customer-location-request-notification"
import { MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY, MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_URL } from "@/lib/mtm/contact-create-request-notification"
import { BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY, bookingReplyLimitNotificationUrl } from "@/lib/booking/whatsapp-reply-limit-notification"
import { INBOX_UNANSWERED_NOTIFICATION_ENTITY, inboxUnansweredNotificationUrl } from "@/lib/inbox/unanswered-alert-notification"
import { BOOKING_REQUEST_NOTIFICATION_ENTITY, bookingRequestNotificationUrl } from "@/lib/booking/whatsapp-request-notification"
import { BOOKING_BIRTHDAY_NOTIFICATION_ENTITY, bookingBirthdayNotificationUrl } from "@/lib/booking/birthday-notification"
import { AI_BUDGET_NOTIFICATION_ENTITY, AI_BUDGET_NOTIFICATION_URL } from "@/lib/ai/budget-exhausted-notification"
import { COMPANY_MAIL_NOTIFICATION_ENTITY, COMPANY_MAIL_NOTIFICATION_URL } from "@/lib/company-mail/notification"
import { WHATSAPP_NUMBER_NOTIFICATION_ENTITY, WHATSAPP_NUMBER_NOTIFICATION_URL } from "@/lib/whatsapp-number-notice"
import { localizeTaskNotification, recogniseTaskNotification } from "@/lib/tasks/task-notification-text"

/**
 * How long an ordinary pop-up stays, and how long a pop-up of the same kind
 * keeps absorbing new arrivals instead of a second one being stacked under it.
 * Zeytun, 2026-12-03: three «Задача выполнена» for tasks other people closed
 * piled down the right edge over the header and the table.
 */
export const NOTIFICATION_TOAST_MS = 6_000

interface Notification {
  id: string
  type: string
  title: string
  message: string
  entityType?: string
  entityId?: string
  url?: string | null
  targetMissing?: boolean
  isRead: boolean
  createdAt: string
}

type ApiEnvelope<T> = {
  success?: boolean
  data?: T
}

const entityUrls: Record<string, string> = {
  task:      "/tasks",
  deal:      "/deals",
  lead:      "/leads",
  contact:   "/contacts",
  company:   "/companies",
  ticket:    "/tickets",
  campaign:  "/campaigns",
  contract:  "/contracts",
  complaint: "/complaints",
  invoice:   "/invoices",
  purchase_order:   "/procurement/orders",
  procurement_tender: "/procurement/tenders",
  procurement_supplier: "/procurement/suppliers",
  procurement_auction: "/procurement/auctions",
  procurement_info: "/procurement/info",
  purchase_request: "/procurement/requests",
  production_order: "/manufacturing/orders",
  call_quality_dispute: "/voip/insights",
  call_quality_report: "/voip/insights",
  social_report: "/social-monitoring?scope=all&view=reports",
  social_finding: "/social-monitoring?scope=all&view=mentions&tone=bad",
  call_quality_complaint: "/voip/insights",
}

function getEntityUrl(type?: string, id?: string) {
  // «Клиент здесь» opens the queue it is decided in, not a card of its own.
  if (type === MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_ENTITY) return MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_URL
  if (type === MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY) return MTM_ATTENDANCE_RISK_NOTIFICATION_URL
  if (type === MTM_ATTENDANCE_REQUEST_NOTIFICATION_ENTITY) return MTM_ATTENDANCE_REQUEST_NOTIFICATION_URL
  if (type === ATTENDANCE_EXPLANATION_NOTIFICATION_ENTITY) return ATTENDANCE_EXPLANATION_NOTIFICATION_URL
  if (type === PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY) return PERSONNEL_CERTIFICATE_NOTIFICATION_URL
  if (type === PERSONNEL_DEADLINE_NOTIFICATION_ENTITY) return PERSONNEL_DEADLINE_NOTIFICATION_URL
  if (type === PERSONNEL_HIRING_NOTIFICATION_ENTITY) return personnelHiringNotificationUrl(id)
  if (type === PERSONNEL_FILE_NOTIFICATION_ENTITY) return personnelFileNotificationUrl(id)
  if (type === MTM_LOCATION_REQUEST_NOTIFICATION_ENTITY) return MTM_LOCATION_REQUEST_NOTIFICATION_URL
  if (type === MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY) return MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_URL
  if (type === BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY) return bookingReplyLimitNotificationUrl(id)
  if (type === INBOX_UNANSWERED_NOTIFICATION_ENTITY) return inboxUnansweredNotificationUrl(id)
  if (type === BOOKING_REQUEST_NOTIFICATION_ENTITY) return bookingRequestNotificationUrl()
  if (type === BOOKING_BIRTHDAY_NOTIFICATION_ENTITY) return bookingBirthdayNotificationUrl()
  if (type === AI_BUDGET_NOTIFICATION_ENTITY) return AI_BUDGET_NOTIFICATION_URL
  if (type === COMPANY_MAIL_NOTIFICATION_ENTITY) return COMPANY_MAIL_NOTIFICATION_URL
  if (type === WHATSAPP_NUMBER_NOTIFICATION_ENTITY) return WHATSAPP_NUMBER_NOTIFICATION_URL
  if (type === "production_stage") return "/manufacturing/my-work"
  if (type === "contract_request") return "/contracts/request"
  if (!type || !id) return null
  const base = entityUrls[type]
  return base ? `${base}/${id}` : null
}

function getNotificationUrl(notification: Notification) {
  if (typeof notification.url === "string") return notification.url
  return getEntityUrl(notification.entityType, notification.entityId)
}

export function NotificationBell() {
  const t = useTranslations("notifications")
  const locale = useLocale()
  const router = useRouter()
  const { data: session, status } = useSession()
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [open, setOpen] = useState(false)
  const orgId = session?.user?.organizationId
  // Who is signed in, not the session object. The object is new on every
  // session read, and next-auth reads it twice on each page load (its own
  // broadcast echoes back), every 15 minutes, and whenever a page loads in
  // another tab of the same browser. Keyed on the object, each read refetched
  // the preferences and the list in every open tab. null while the first read
  // is in flight; update() keeps the user, so it does not move the key.
  const userId = session?.user?.id
  const identityKey = userId ? `${userId}:${orgId ?? ""}` : status === "loading" ? null : "signed-out"

  // De-dup: track seen notification IDs to avoid toasting historical or already-seen ones.
  const seenIds = useRef<Set<string>>(new Set())
  // On first load we baseline the set — no toast. Subsequent fetches toast new arrivals.
  const initialized = useRef(false)

  // Section push prefs: section key → push enabled (fetched once on mount).
  // null = not yet loaded (treat as ungated — keep toasting until prefs load).
  const pushPrefs = useRef<Record<string, boolean> | null>(null)
  // Kinds the person switched off one by one (same fetch).
  const kindsOff = useRef<Set<string>>(new Set())
  // What the button of a pop-up does. A ref, because the pop-up is raised by the
  // poll, which must not restart every time the click handler is rebuilt.
  const openFromToast = useRef<(n: Notification, url: string) => void>(() => {})
  // Pop-ups on the screen now, by kind: what each already says, and until when
  // a newcomer of the same kind joins it rather than raising its own.
  const shownGroups = useRef<Map<string, { lines: string[]; count: number; until: number }>>(new Map())

  useEffect(() => {
    if (identityKey === null) return
    const load = () => fetch("/api/v1/users/me/notification-preferences")
      .then((r) => readJsonSafely<ApiEnvelope<{ sections: Array<{ key: string; push: boolean; types?: Array<{ key: string; enabled: boolean }> }> }>>(r))
      .then((json) => {
        if (json?.success && json.data) {
          const map: Record<string, boolean> = {}
          const off = new Set<string>()
          for (const s of json.data.sections) {
            map[s.key] = s.push
            for (const type of s.types ?? []) if (!type.enabled) off.add(type.key)
          }
          pushPrefs.current = map
          kindsOff.current = off
        }
      })
      .catch(() => {/* best-effort: keep toasting if fetch fails */})
    void load()
    // Read once per sign-in, and again when the settings page saves them here
    // or in another tab of this browser.
    return onNotificationPreferencesChanged(() => { void load() })
  }, [identityKey])

  // One pop-up per kind of event, in the viewer's language. A kind already on
  // the screen is updated in place («3 tasks completed»), not stacked.
  const raiseGrouped = useCallback((arrived: Notification[], room: number) => {
    const now = Date.now()
    for (const [key, group] of shownGroups.current) if (group.until <= now) shownGroups.current.delete(key)
    const byKind = new Map<string, { title: string; message: string; taskKind: string | null; lines: string[] }>()
    for (const n of arrived) {
      const shown = localizeTaskNotification(n, locale)
      const task = n.entityType === "task" ? recogniseTaskNotification(n.title, n.message) : null
      const key = task ? `task:${task.kind}` : `${n.entityType ?? ""}|${shown.title}`
      const entry = byKind.get(key) ?? { title: shown.title, message: shown.message, taskKind: task?.kind ?? null, lines: [] }
      entry.lines.push(task ? `«${task.taskTitle}»` : shown.message || shown.title)
      byKind.set(key, entry)
    }
    for (const [key, entry] of [...byKind].slice(0, Math.max(0, room))) {
      const earlier = shownGroups.current.get(key)
      const lines = [...entry.lines, ...(earlier?.lines ?? [])] // newest first, as the list
      const count = (earlier?.count ?? 0) + entry.lines.length
      shownGroups.current.set(key, { lines: lines.slice(0, 2), count, until: now + NOTIFICATION_TOAST_MS })
      let title = entry.title
      let description = entry.message
      if (count > 1) {
        title = entry.taskKind === "completed" ? t("groupTasksCompleted", { count })
          : entry.taskKind === "assigned" ? t("groupTasksAssigned", { count })
          : entry.taskKind === "created" ? t("groupTasksCreated", { count })
          : t("groupTitle", { title: entry.title, count })
        const rest = count - Math.min(count, 2)
        description = lines.slice(0, 2).join(", ") + (rest > 0 ? ` ${t("groupMore", { count: rest })}` : "")
      }
      toast(title, { id: `notifications:${key}`, description: description || undefined, duration: NOTIFICATION_TOAST_MS })
    }
  }, [locale, t])

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/notifications", {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await readJsonSafely<ApiEnvelope<{ notifications: Notification[]; unreadCount: number }>>(res)
      if (json?.success && json.data) {
        const incoming: Notification[] = json.data.notifications
        if (!initialized.current) {
          // First load — record all current IDs as baseline; no toast.
          incoming.forEach((n) => seenIds.current.add(n.id))
          initialized.current = true
        } else {
          // Subsequent polls — toast only unread notifications we haven't seen yet.
          // Ordinary ones of one kind become ONE pop-up, however many arrive.
          const ordinary: Notification[] = []
          let toasted = 0
          for (const n of incoming) {
            if (!seenIds.current.has(n.id)) {
              seenIds.current.add(n.id)
              if (!n.isRead && toasted < 3) {
                // Section-level push gate: derive the section from entityType.
                // FIX B (bell fail-closed): an unknown/unmapped section must NOT toast.
                // - prefs not yet loaded (null) → keep toasting (best-effort until load)
                // - section unknown (null) → fail-closed: suppress toast (unmapped entityType)
                // - section known → toast only if push pref is on (default true)
                const section = deriveSection(n.entityType ?? "")
                const urgentKind = n.entityType === MTM_LOCATION_REQUEST_NOTIFICATION_ENTITY ? MTM_LOCATION_REQUEST_NOTIFICATION_KIND
                  : n.entityType === MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_ENTITY ? MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_KIND
                  : n.entityType === MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY ? MTM_ATTENDANCE_RISK_NOTIFICATION_KIND
                  : n.entityType === MTM_ATTENDANCE_REQUEST_NOTIFICATION_ENTITY ? MTM_ATTENDANCE_REQUEST_NOTIFICATION_KIND
                  : n.entityType === ATTENDANCE_EXPLANATION_NOTIFICATION_ENTITY ? ATTENDANCE_EXPLANATION_NOTIFICATION_KIND
                  : n.entityType === PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY ? PERSONNEL_CERTIFICATE_NOTIFICATION_KIND
                  : n.entityType === PERSONNEL_DEADLINE_NOTIFICATION_ENTITY ? PERSONNEL_DEADLINE_NOTIFICATION_KIND
                  : n.entityType === PERSONNEL_HIRING_NOTIFICATION_ENTITY ? PERSONNEL_HIRING_NOTIFICATION_KIND
                  : n.entityType === PERSONNEL_FILE_NOTIFICATION_ENTITY ? PERSONNEL_FILE_NOTIFICATION_KIND : null
                const waitingAgent = urgentKind !== null
                // Called with @ in a record's «Müzakirə»: somebody waits for this person's answer.
                const calledKind = calledInDiscussion(n.entityType, n.entityId)
                const prefAllows = waitingAgent || calledKind
                  // Not the section's switch (off by default for «Route & Field»): this
                  // one is shown until the person switches off this very kind.
                  ? !kindsOff.current.has((urgentKind ?? calledKind)!)
                  : pushPrefs.current === null ||
                    (section !== null && (pushPrefs.current[section] ?? true))
                if (prefAllows) {
                  if (waitingAgent) {
                    // An agent may be standing at the customer's door: this one
                    // stays on the screen and carries its own way to the queue.
                    const url = getNotificationUrl(n)
                    toast.warning(n.title, {
                      description: n.message || undefined,
                      duration: MTM_LOCATION_REQUEST_TOAST_MS,
                      closeButton: true,
                      action: url ? { label: t("openRequest"), onClick: () => openFromToast.current(n, url) } : undefined,
                    })
                    toasted++
                  } else {
                    ordinary.push(n)
                  }
                }
              }
            }
          }
          // Still no more than three pop-ups per read — now three kinds, not three rows.
          raiseGrouped(ordinary, 3 - toasted)
        }
        setNotifications(incoming)
        setUnreadCount(json.data.unreadCount)
      }
    } catch {}
  }, [orgId, t, raiseGrouped])

  // Read when the shell's event stream says a notification arrived for this
  // person; without the stream, every 10 s (snappier toast popups for inbound +
  // participant notifications, was 30s). On screen only; a tab coming back
  // reads at once, so what arrived meanwhile pops up on return.
  useShellRefresh("notifications", () => void fetchNotifications(), 10000, identityKey !== null, {
    // Read in another tab lowers the count without an event: catch up when shown.
    readOnReturnAfterMs: 30_000,
  })

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    setOpen(nextOpen)
    if (nextOpen) void fetchNotifications()
  }, [fetchNotifications])

  const markAllRead = async () => {
    try {
      await fetch("/api/v1/notifications", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify({ markAll: true }),
      })
      fetchNotifications()
    } catch (err) { console.error(err) }
  }

  const handleNotificationClick = (n: Notification, url: string | null) => {
    setOpen(false)
    if (!n.isRead) {
      fetch("/api/v1/notifications", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
        body: JSON.stringify({ ids: [n.id] }),
      }).then(() => fetchNotifications()).catch((err: unknown) => console.error(err))
    }
    if (url) router.push(url)
  }
  useEffect(() => {
    openFromToast.current = handleNotificationClick
  })

  const typeColors: Record<string, string> = {
    info: "bg-blue-500",
    warning: "bg-yellow-500",
    error: "bg-red-500",
    success: "bg-green-500",
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("title")}
          className="relative rounded-md p-2 transition-colors hover:bg-muted"
        >
          <Bell className="h-5 w-5 text-muted-foreground" />
          {unreadCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={10}
        collisionPadding={12}
        className="z-[1000] max-h-96 w-80 overflow-hidden rounded-lg border border-border bg-background p-0 shadow-xl"
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h4 className="text-sm font-medium">{t("title")}</h4>
          {unreadCount > 0 && (
            <Button variant="ghost" size="sm" onClick={markAllRead} className="h-7 text-xs">
              <Check className="mr-1 h-3 w-3" /> {t("markAllRead")}
            </Button>
          )}
        </div>
        <div className="max-h-72 overflow-y-auto">
          {notifications.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground">
              {t("noNotifications")}
            </div>
          ) : (
            notifications.slice(0, 20).map(n => {
              const url = getNotificationUrl(n)
              const shown = localizeTaskNotification(n, locale)
              return (
                <div
                  key={n.id}
                  onClick={() => handleNotificationClick(n, url)}
                  className={`border-b px-4 py-3 transition-colors last:border-0 hover:bg-muted/50 ${!n.isRead ? "bg-muted/30" : ""} ${url ? "cursor-pointer" : "cursor-default"}`}
                >
                  <div className="flex items-start gap-2">
                    <div className={`mt-1.5 h-2 w-2 flex-shrink-0 rounded-full ${typeColors[n.type] || "bg-muted-foreground/50"}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{shown.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{shown.message}</p>
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        {new Date(n.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
