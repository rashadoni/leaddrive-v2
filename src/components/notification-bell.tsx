"use client"

import { MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_ENTITY, MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_URL, MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_KIND } from "@/lib/mtm/attendance-installation-notification"
import { MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY, MTM_ATTENDANCE_RISK_NOTIFICATION_URL, MTM_ATTENDANCE_RISK_NOTIFICATION_KIND } from "@/lib/mtm/attendance-risk-notification"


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
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { readJsonSafely } from "@/lib/http/read-json-safely"
import { useShellRefresh } from "@/components/shell-events-provider"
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
import { AI_BUDGET_NOTIFICATION_ENTITY, AI_BUDGET_NOTIFICATION_URL } from "@/lib/ai/budget-exhausted-notification"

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
}

function getEntityUrl(type?: string, id?: string) {
  // «Клиент здесь» opens the queue it is decided in, not a card of its own.
  if (type === MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_ENTITY) return MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_URL
  if (type === MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY) return MTM_ATTENDANCE_RISK_NOTIFICATION_URL
  if (type === MTM_ATTENDANCE_REQUEST_NOTIFICATION_ENTITY) return MTM_ATTENDANCE_REQUEST_NOTIFICATION_URL
  if (type === ATTENDANCE_EXPLANATION_NOTIFICATION_ENTITY) return ATTENDANCE_EXPLANATION_NOTIFICATION_URL
  if (type === MTM_LOCATION_REQUEST_NOTIFICATION_ENTITY) return MTM_LOCATION_REQUEST_NOTIFICATION_URL
  if (type === MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY) return MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_URL
  if (type === BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY) return bookingReplyLimitNotificationUrl(id)
  if (type === AI_BUDGET_NOTIFICATION_ENTITY) return AI_BUDGET_NOTIFICATION_URL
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
          // Cap at 3 toasts per poll to avoid flooding.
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
                  : n.entityType === ATTENDANCE_EXPLANATION_NOTIFICATION_ENTITY ? ATTENDANCE_EXPLANATION_NOTIFICATION_KIND : null
                const waitingAgent = urgentKind !== null
                const prefAllows = waitingAgent
                  // Not the section's switch (off by default for «Route & Field»): this
                  // one is shown until the person switches off this very kind.
                  ? !kindsOff.current.has(urgentKind!)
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
                  } else {
                    toast(n.title, { description: n.message || undefined })
                  }
                  toasted++
                }
              }
            }
          }
        }
        setNotifications(incoming)
        setUnreadCount(json.data.unreadCount)
      }
    } catch {}
  }, [orgId, t])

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
              return (
                <div
                  key={n.id}
                  onClick={() => handleNotificationClick(n, url)}
                  className={`border-b px-4 py-3 transition-colors last:border-0 hover:bg-muted/50 ${!n.isRead ? "bg-muted/30" : ""} ${url ? "cursor-pointer" : "cursor-default"}`}
                >
                  <div className="flex items-start gap-2">
                    <div className={`mt-1.5 h-2 w-2 flex-shrink-0 rounded-full ${typeColors[n.type] || "bg-muted-foreground/50"}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{n.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{n.message}</p>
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
