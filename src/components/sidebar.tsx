"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"
import { ChevronRight, PanelLeftClose, PanelLeftOpen, Search, X } from "lucide-react"
import {
  NAV_ACTIVE_ICON,
  RAW_LOCATION_CHANGE_EVENT,
  SUPPORT_NAV_SECTION_ORDER,
  accessibleNavItems,
  isMenuEntry,
  menuPathname,
  navItemMatchesSearch,
  navItemPathname,
  activeNavBase,
  type NavItem,
  type SupportNavSection,
} from "@/lib/nav-items"
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react"
import { withoutFullViewEntries } from "@/lib/clm/simple-view"
import { useContractsSimpleView } from "@/lib/clm/use-contracts-simple-view"
import { Logo } from "@/components/logo"
import { StaffDriveLogo } from "@/components/staffdrive-logo"
import { usePageBrand } from "@/components/brand-context"
import { menuAtAddress } from "@/lib/brand-menu"
import { useTranslations } from "next-intl"
import { useTicketBadge } from "@/contexts/ticket-badge-context"
import { useShellRefresh } from "@/components/shell-events-provider"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import { SIGNATURES_CHANGED } from "@/lib/sign-docs/signatures-changed"
import { REQUESTS_CHANGED } from "@/lib/requests/requests-changed"
import { MTM_REQUESTS_CHANGED } from "@/lib/mtm/agent-requests-changed"
import { SEQUENCE_TOUCHES_CHANGED } from "@/lib/client/sequence-touch-events"
import { PLANOGRAM_QUEUE_CHANGED, planogramRequest } from "@/components/mtm/planogram/planogram-client"
import { SidebarBoardTree } from "@/components/sidebar-board-tree"
import { WALL_SETTINGS_GROUP, navGroupModuleId, sidebarGroupOrder } from "@/lib/module-wall"
import { moduleLineIcon } from "@/lib/module-line-icons"
import { createPortal } from "react-dom"

// Hoisted out of their own group and shown directly under /dashboard. Both are
// AI surfaces a director opens first thing, and both lived in Analytics — which
// sits far enough down the sidebar that it needs scrolling AND a group expand.
// The owner's reaction to the voice console living there was simply "и где он".
const SIDEBAR_TOP_PINNED_HREFS = new Set(["/ai/actions", "/ai/voice"])
const SIDEBAR_TOP_PIN_TARGET_HREF = "/dashboard"
const SIDEBAR_TOP_PIN_GROUP = "CRM"

// From this many modules on, the menu names the wall's blocks above them: a short menu reads without captions.
const SIDEBAR_CAPTIONS_FROM = 10

// The attribute an entry's number carries, for the tests and tours that look for it.
const BADGE_MARKS: Readonly<Record<string, string>> = {
  "/signatures": "data-signatures-badge",
  "/requests": "data-requests-badge",
  "/sequences": "data-sequence-touch-badge",
  "/mtm/planograms": "data-planogram-badge",
  "/mtm/requests": "data-mtm-requests-badge",
}

// NavItem type, the `navItems` array, and the GROUP_* colour maps now live in
// `@/lib/nav-items` (imported above) so every navigation surface — sidebar,
// App Launcher, Cmd+K palette, dashboard Quick Access — shares one source of
// truth. Edit that file to add or change a menu entry.

interface SidebarProps {
  org: { plan: string; addons?: string[]; modules?: Record<string, boolean>; role?: string }
  /**
   * False while the client session is still hydrating. The sidebar then
   * renders a skeleton instead of computing the menu from a DEFAULT org
   * context — that default hides module-gated groups (MTM/Finance/Omni),
   * which users repeatedly reported as "все меню пропали".
   */
  sessionLoaded?: boolean
}

/** The local desktop notice for new visitor messages, when the CRM is on screen but not focused. */
function notifyWebChat(delta: number) {
  if (typeof window === "undefined" || !("Notification" in window)) return
  if (Notification.permission !== "granted") return
  // Only fire when the CRM is not actively focused.
  if (document.visibilityState === "visible" && document.hasFocus()) return
  try {
    const n = new Notification("New web chat message", {
      body: delta === 1 ? "A visitor is waiting" : `${delta} new messages from visitors`,
      icon: "/favicon.ico",
      tag: "ld-webchat-global",
    })
    n.onclick = () => {
      try { window.focus() } catch {}
      window.location.href = "/inbox/web-chat"
      n.close()
    }
  } catch {}
}

/** The page you are on where pages are the menu itself (StaffDrive): lit as a module is in every other menu. */
const PAGE_LIT = "bg-gradient-to-r from-[#FF7A2F]/25 to-[#FF7A2F]/[0.07] font-bold text-white ring-1 ring-inset ring-[#FF9A5C]/35"

export function Sidebar({ org, sessionLoaded = true }: SidebarProps) {
  const pathname = usePathname()
  // Реальный window.location.search: страницы с raw-history URL-контрактом
  // (/social-monitoring) не обновляют canonicalUrl роутера, поэтому
  // useSearchParams для подсветки непригоден — слушаем location напрямую.
  // Пустая строка на SSR → на первом рендере query-пункты просто не активны.
  const [locationSearch, setLocationSearch] = useState("")
  useEffect(() => {
    const sync = () => setLocationSearch(window.location.search)
    sync()
    window.addEventListener("popstate", sync)
    window.addEventListener(RAW_LOCATION_CHANGE_EVENT, sync)
    return () => {
      window.removeEventListener("popstate", sync)
      window.removeEventListener(RAW_LOCATION_CHANGE_EVENT, sync)
    }
    // pathname в зависимостях: router-навигации (Link с другой страницы) не
    // диспатчат ни popstate, ни наше событие — ловим их сменой pathname.
  }, [pathname])

  // Навигация по query-пунктам ТОГО ЖЕ роута идёт тем же raw-history
  // контрактом, что и сама страница: pushState + синтетический popstate,
  // который её hydrateFromLocation уже слушает. Router.push здесь непригоден:
  // после внутристраничных raw-pushState его canonicalUrl устаревает, и клик
  // в «тот же» URL молча не делает ничего (URL меняется, экран — нет).
  // Модифицированные клики (новая вкладка/окно) отдаём браузеру.
  const navigateRawHref = (event: ReactMouseEvent, href: string): void => {
    if (!href.includes("?")) return // обычные пункты — стандартный Link/router
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    if (navItemPathname(href) !== pathname) return // другой роут — обычный Link/router
    event.preventDefault()
    window.history.pushState(window.history.state, "", href)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }
  const [collapsed, setCollapsed] = useState(false)
  const [isNarrowViewport, setIsNarrowViewport] = useState(false)
  const t = useTranslations("nav")
  const tw = useTranslations("moduleWall")
  const { newTicketCount } = useTicketBadge()
  // A page inside another entry (`partOf`) is that entry's tab, not a menu line.
  const { brand, personnelOnly } = usePageBrand()
  const staff = brand === "staffdrive"
  // In StaffDrive's menu Personnel's own «Parametrlər» stands among the pages; the company's account goes by another name.
  const groupName = (group: string) => (staff && group === WALL_SETTINGS_GROUP ? t("staffDriveAccount") : t(`groups.${group}`))
  const allAccessibleItems = useMemo(
    () => menuAtAddress(accessibleNavItems(org).filter(isMenuEntry), personnelOnly),
    [org, personnelOnly],
  )
  // «Простой вид договоров» (src/lib/clm/simple-view.ts): with the organization's
  // switch on, the contracts group lists three entries instead of nine. The six
  // left out still open by address and from the menu search of the full view.
  const hasContracts = allAccessibleItems.some((item) => item.href === "/contracts")
  const { simple: contractsSimpleView } = useContractsSimpleView(hasContracts)
  const accessibleItems = useMemo(
    () => withoutFullViewEntries(allAccessibleItems, hasContracts && contractsSimpleView),
    [allAccessibleItems, hasContracts, contractsSimpleView],
  )
  const webChatEnabled = accessibleItems.some((item) => item.href === "/inbox")
  const [webChatUnread, setWebChatUnread] = useState(0)
  const [inboxNotifCount, setInboxNotifCount] = useState(0)
  const sequencesEnabled = accessibleItems.some((item) => item.href === "/sequences")
  const signaturesEnabled = accessibleItems.some((item) => item.href === "/signatures")
  const requestsEnabled = accessibleItems.some((item) => item.href === "/requests")
  const [sequenceTouches, setSequenceTouches] = useState({ due: 0, overdue: 0 })
  const [mySignatures, setMySignatures] = useState(0)
  const [myRequests, setMyRequests] = useState(0)
  const agentRequestsEnabled = accessibleItems.some((item) => item.href === "/mtm/requests")
  const [agentRequests, setAgentRequests] = useState(0)
  const planogramsEnabled = accessibleItems.some((item) => item.href === "/mtm/planograms")
  const [planogramPhotos, setPlanogramPhotos] = useState(0)
  const prevUnread = useRef(0)

  // Sidebar menu search — flat fuzzy match over translated labels so users
  // can find any page without remembering which group it lives in. Cmd/Ctrl+K
  // focuses the input from anywhere; Esc clears + blurs.
  const [searchQuery, setSearchQuery] = useState("")
  const searchInputRef = useRef<HTMLInputElement>(null)
  // Platform-specific shortcut hint — Mac shows ⌘, everything else Ctrl.
  // Detected once on mount so SSR can render the Ctrl default without a
  // hydration mismatch (server doesn't know the client's platform).
  const [shortcutLabel, setShortcutLabel] = useState("Ctrl+K")
  useEffect(() => {
    if (typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)) {
      setShortcutLabel("⌘K")
    }
  }, [])

  useEffect(() => {
    if (typeof window === "undefined") return
    const media = window.matchMedia("(max-width: 1023px)")
    const syncViewport = () => setIsNarrowViewport(media.matches)
    syncViewport()
    media.addEventListener("change", syncViewport)
    return () => media.removeEventListener("change", syncViewport)
  }, [])

  // Once per page load. This used to share the effect below, which re-runs
  // when the menu learns the organisation's modules, so every load registered
  // the subscription twice (vapid-key + subscribe, two pairs).
  useEffect(() => {
    // Lazy-ask Notification permission + register Web Push subscription on
    // first user click. Browsers reject both without a user gesture; once
    // granted, push works even when the browser is fully closed (sw.js).
    if (typeof window !== "undefined" && "Notification" in window) {
      const askAndSubscribe = () => {
        document.removeEventListener("click", askAndSubscribe)
        import("@/lib/push-client")
          .then(m => m.registerPush())
          .catch(() => {
            // Fallback: at least ask for Notification permission
            if (Notification.permission === "default") Notification.requestPermission().catch(() => {})
          })
      }
      if (Notification.permission === "default") {
        document.addEventListener("click", askAndSubscribe, { once: true })
      } else if (Notification.permission === "granted") {
        // Refresh subscription silently on mount (idempotent upsert)
        import("@/lib/push-client").then(m => m.registerPush()).catch(() => {})
      }
    }
  }, [])

  // Both badges are read when the shell's event stream says they changed — a
  // visitor wrote, a notification arrived — and only while the tab is on
  // screen; without the stream, every 30 s and 20 s as before. A visitor
  // writing while the tab is hidden or closed reaches people through the web
  // push the message route sends: the assignee and collaborators, or admins,
  // managers and support while the chat is unassigned. A sales user with only
  // a hidden tab no longer gets the local Notification below; it covers a tab
  // on screen in an unfocused window.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const readWebChatUnread = useCallback(async () => {
    try {
      const since = typeof window !== "undefined" ? localStorage.getItem("webChatLastReadAt") : null
      const url = since
        ? `/api/v1/web-chat/sessions/unread-count?since=${encodeURIComponent(since)}`
        : "/api/v1/web-chat/sessions/unread-count"
      const res = await fetch(url)
      if (!res.ok) return
      const data = await res.json()
      if (mounted.current && data.success) {
        const next = data.data.count as number
        if (next > prevUnread.current && prevUnread.current > 0) {
          notifyWebChat(next - prevUnread.current)
        }
        prevUnread.current = next
        setWebChatUnread(next)
      }
    } catch {}
  }, [])
  useShellRefresh("webchat", () => void readWebChatUnread(), 30000, webChatEnabled)
  useEffect(() => {
    if (webChatEnabled) return
    setWebChatUnread(0)
  }, [webChatEnabled])

  // Inbox badge — conversations with an unread customer message that are this person's, they take
  // part in, or nobody's (lib/inbox/unread-conversations). It used to count inbox notifications,
  // which go to the assignee and participants only, so an unassigned conversation — most of them —
  // never showed here (owner 2026-12-02). Read when a customer writes, or every 20 s without the stream.
  const readInboxBadge = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/inbox/unread-count")
      if (!res.ok) return
      const data = await res.json()
      if (mounted.current && data?.success) setInboxNotifCount(data.data.count || 0)
    } catch {}
  }, [])
  useShellRefresh("inbox", () => void readInboxBadge(), 20000, true, { readOnReturnAfterMs: 30_000 })
  useEffect(() => {
    // Immediate refresh when the inbox marks a conversation read (don't wait for the next read).
    const onInboxRead = () => { void readInboxBadge() }
    window.addEventListener("inbox-notifs-read", onInboxRead)
    return () => window.removeEventListener("inbox-notifs-read", onInboxRead)
  }, [readInboxBadge])

  // «Сценарии продаж» badge — the person's touches due today, red while any is late (owner 2026-12-08).
  // Read on load, every 5 minutes while the tab is on screen, and at once when a touch is closed in this
  // tab (announceSequenceTouchesChanged). No stream event: touches fall due by the clock, not by a write.
  useEffect(() => {
    if (!sequencesEnabled) {
      setSequenceTouches({ due: 0, overdue: 0 })
      return
    }
    const read = async () => {
      try {
        const res = await fetch(`/api/v1/sequences/touches/count?tzOffset=${new Date().getTimezoneOffset()}`)
        if (!res.ok) return
        const body = await res.json()
        if (mounted.current && body?.success) setSequenceTouches({ due: body.data.due || 0, overdue: body.data.overdue || 0 })
      } catch {}
    }
    void read()
    const stop = startVisibleInterval(() => void read(), 5 * 60_000)
    const onChanged = () => { void read() }
    window.addEventListener(SEQUENCE_TOUCHES_CHANGED, onChanged)
    return () => {
      stop()
      window.removeEventListener(SEQUENCE_TOUCHES_CHANGED, onChanged)
    }
  }, [sequencesEnabled])

  // «İmzalar» badge — documents waiting for this person's own signature (owner's mock, 2026-12-13).
  // The bell says it at once; the number is read like the touches above, and again after any press here.
  useEffect(() => {
    if (!signaturesEnabled) {
      setMySignatures(0)
      return
    }
    const read = async () => {
      try {
        const res = await fetch("/api/v1/signatures/count")
        if (!res.ok) return
        const body = await res.json()
        if (mounted.current && body?.success) setMySignatures(body.data.count || 0)
      } catch {}
    }
    void read()
    const stop = startVisibleInterval(() => void read(), 5 * 60_000)
    const onChanged = () => { void read() }
    window.addEventListener(SIGNATURES_CHANGED, onChanged)
    return () => {
      stop()
      window.removeEventListener(SIGNATURES_CHANGED, onChanged)
    }
  }, [signaturesEnabled])

  // «Sorğular» badge — requests waiting for this person's decision; read the same way.
  useEffect(() => {
    if (!requestsEnabled) {
      setMyRequests(0)
      return
    }
    const read = async () => {
      try {
        const res = await fetch("/api/v1/requests/count")
        if (!res.ok) return
        const body = await res.json()
        if (mounted.current && body?.success) setMyRequests(body.data.waiting || 0)
      } catch {}
    }
    void read()
    const stop = startVisibleInterval(() => void read(), 5 * 60_000)
    const onChanged = () => { void read() }
    window.addEventListener(REQUESTS_CHANGED, onChanged)
    return () => {
      stop()
      window.removeEventListener(REQUESTS_CHANGED, onChanged)
    }
  }, [requestsEnabled])

  // «Sorğular» of the field (owner 2026-12-28) — agents' requests waiting for this manager's decision.
  useEffect(() => {
    if (!agentRequestsEnabled) {
      setAgentRequests(0)
      return
    }
    const read = async () => {
      try {
        const res = await fetch("/api/v1/mtm/requests/count")
        if (!res.ok) return
        const body = await res.json()
        if (mounted.current && body?.success) setAgentRequests(body.data.waiting || 0)
      } catch {}
    }
    void read()
    const stop = startVisibleInterval(() => void read(), 5 * 60_000)
    const onChanged = () => { void read() }
    window.addEventListener(MTM_REQUESTS_CHANGED, onChanged)
    return () => {
      stop()
      window.removeEventListener(MTM_REQUESTS_CHANGED, onChanged)
    }
  }, [agentRequestsEnabled])

  // «Planoqram» badge — shelf photos waiting for a look. Read like the touches above: on load, every
  // 5 minutes while the tab is on screen, and at once when one is checked in this tab.
  useEffect(() => {
    if (!planogramsEnabled) {
      setPlanogramPhotos(0)
      return
    }
    const read = async () => {
      const answer = await planogramRequest<{ waiting: number }>("/checks/count")
      if (mounted.current && answer.ok) setPlanogramPhotos(answer.data.waiting || 0)
    }
    void read()
    const stop = startVisibleInterval(() => void read(), 5 * 60_000)
    const onChanged = () => { void read() }
    window.addEventListener(PLANOGRAM_QUEUE_CHANGED, onChanged)
    return () => {
      stop()
      window.removeEventListener(PLANOGRAM_QUEUE_CHANGED, onChanged)
    }
  }, [planogramsEnabled])

  // Filter sidebar items by org modules/features/plan. The gate logic lives in
  // `accessibleNavItems` (@/lib/nav-items) so the sidebar, App Launcher, Cmd+K
  // palette, and dashboard Quick Access strip all gate identically: superadmin
  // sees every item; everyone else is subject to `hasModule` + feature flags.
  //
  // Memoized — prevents re-filtering ~113 items on every badge-polling re-render (30s/60s)
  //
  // The groups stand in the wall's order — block after block as «Все модули» lays them out, the settings last
  // (owner 2026-12-21, mock «Меню, помощник настройки…»): a module is found in the same place on both screens.
  const groupOrder = useMemo(
    () => sidebarGroupOrder([...new Set(accessibleItems.map((item) => item.group))]),
    [accessibleItems]
  )
  const groups = useMemo(
    () => [...groupOrder.blocks.flatMap((block) => block.groups), ...(groupOrder.settings ? [WALL_SETTINGS_GROUP] : [])],
    [groupOrder]
  )
  const captions = groups.length - (groupOrder.settings ? 1 : 0) >= SIDEBAR_CAPTIONS_FROM
  // Under an icon of the folded menu there is room for one short word; a group without one keeps its full name.
  const shortGroupName = (group: string) => (staff && group === WALL_SETTINGS_GROUP ? groupName(group) : t.has(`groupsShort.${group}`) ? t(`groupsShort.${group}`) : groupName(group))

  // Какой ОДИН пункт выбран текущим URL — правило целиком в nav-items.ts
  // (`activeNavBase`), чтобы подсветка и открытая группа не разъезжались и
  // чтобы его можно было покрыть юнит-тестом без рендера сайдбара.
  const activeBase = useMemo(
    () => activeNavBase(accessibleItems, menuPathname(pathname)),
    [accessibleItems, pathname]
  )

  // Пункты query-параметризованных разделов (виды /social-monitoring) активны,
  // когда совпал pathname И каждый параметр из href присутствует в текущем URL.
  // Несколько таких пунктов делят один pathname — у всех base === activeBase,
  // и различает их именно проверка query ниже.
  const isItemActive = (item: NavItem): boolean => {
    const base = navItemPathname(item.href)
    if (!base || base !== activeBase) return false
    const queryIndex = item.href.indexOf("?")
    if (queryIndex === -1) return true
    const current = new URLSearchParams(locationSearch)
    for (const [key, value] of new URLSearchParams(item.href.slice(queryIndex + 1)).entries()) {
      if (current.get(key) !== value) return false
    }
    return true
  }
  const sidebarItemsByGroup = useMemo(() => {
    const pinnedTopItems = accessibleItems.filter((item) => SIDEBAR_TOP_PINNED_HREFS.has(item.href))
    const pinnedTopHrefs = new Set(pinnedTopItems.map((item) => item.href))

    return new Map(groups.map((group) => {
      const groupItems = accessibleItems.filter((item) => item.group === group && !pinnedTopHrefs.has(item.href))
      if (group !== SIDEBAR_TOP_PIN_GROUP || pinnedTopItems.length === 0) return [group, groupItems] as const

      return [
        group,
        groupItems.flatMap((item) => (
          item.href === SIDEBAR_TOP_PIN_TARGET_HREF ? [item, ...pinnedTopItems] : [item]
        )),
      ] as const
    }))
  }, [accessibleItems, groups])

  // Search results match translated labels/aliases, groups and Support sections
  // case-insensitively. Returns null when query is empty
  // so the rendering branch can fall back to the normal grouped accordion.
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return null
    return accessibleItems.filter((item) => {
      const groupLabel = groupName(item.group).toLowerCase()
      const sectionLabel = item.supportSection ? t(`supportSections.${item.supportSection}`).toLowerCase() : ""
      return navItemMatchesSearch(item, q, t) || groupLabel.includes(q) || sectionLabel.includes(q)
    })
  }, [searchQuery, accessibleItems, t])

  // Global Cmd/Ctrl+K shortcut to focus the menu search from anywhere.
  // Skip when collapsed (input isn't rendered) or when the user is typing
  // in another input/textarea/contenteditable (don't steal focus mid-edit).
  //
  // Uses CAPTURE phase so rich-text editors (Slate/TipTap/CodeMirror) that
  // already stopPropagation on Cmd+K in their own handlers still let us
  // through. Without capture, those editors would swallow the hotkey.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (collapsed) return
      const cmd = e.metaKey || e.ctrlKey
      if (!cmd || e.key !== "k") return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) {
        // Allow if we're already in OUR own search input — re-focus is harmless
        if (target !== searchInputRef.current) return
      }
      e.preventDefault()
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    }
    document.addEventListener("keydown", handler, true)
    return () => document.removeEventListener("keydown", handler, true)
  }, [collapsed])

  // ── Accordion state ──────────────────────────────────────────────────────
  // Compute which group the current route belongs to
  const activeGroup = useMemo(
    () => {
      // Группа выбирается по pathname-части href (без query): любой URL
      // /social-monitoring?... держит группу «Sosial monitorinq» открытой,
      // даже когда ни один конкретный пункт (query-набор) не совпал — все они
      // делят один base, поэтому base-совпадения здесь достаточно.
      // Тот же activeBase, что и у подсветки: иначе открытая группа и
      // выделенный пункт могли разъехаться на вложенных URL.
      if (!activeBase) return ""
      const activeItem = accessibleItems.find((item) => navItemPathname(item.href) === activeBase)
      if (!activeItem) return ""
      return SIDEBAR_TOP_PINNED_HREFS.has(activeItem.href) ? SIDEBAR_TOP_PIN_GROUP : activeItem.group
    },
    [accessibleItems, activeBase]
  )

  // openGroups: accordion state. By default ONLY the active section's group is
  // open; the rest are collapsed. Manual toggles may open extra groups, but any
  // route change collapses back to just the active group (see effect below).
  // Intentionally NOT persisted to localStorage — the open set is derived from
  // the current route, so a reload always lands on "active group open, rest
  // collapsed" instead of restoring a pile of previously-opened groups.
  const [openGroups, setOpenGroups] = useState<Set<string>>(
    () => new Set(activeGroup ? [activeGroup] : [])
  )
  const [openSupportSections, setOpenSupportSections] = useState<Set<SupportNavSection>>(() => new Set(["work"]))
  const [supportSectionsHydrated, setSupportSectionsHydrated] = useState(false)

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("support-nav-open-sections") || "[]") as unknown
      if (Array.isArray(stored)) {
        const valid = stored.filter((value): value is SupportNavSection => SUPPORT_NAV_SECTION_ORDER.includes(value as SupportNavSection))
        setOpenSupportSections(new Set(valid.length > 0 ? valid : ["work"]))
      }
    } catch {
      setOpenSupportSections(new Set(["work"]))
    } finally {
      setSupportSectionsHydrated(true)
    }
  }, [])

  useEffect(() => {
    if (!supportSectionsHydrated) return
    localStorage.setItem("support-nav-open-sections", JSON.stringify([...openSupportSections]))
  }, [openSupportSections, supportSectionsHydrated])

  const activeSupportSection = useMemo(() => {
    if (!activeBase) return null
    return accessibleItems.find((item) => navItemPathname(item.href) === activeBase)?.supportSection || null
  }, [accessibleItems, activeBase])

  // When the route changes: collapse the accordion back to ONLY the active
  // section's group, closing any groups the user manually opened. This is what
  // gives "switch to Marketing → only Marketing open, everything else collapsed".
  // The size===1 guard skips a redundant state update when already active-only.
  // rAF fires before React commits the new openGroups state, but the active item
  // is always rendered (only clipped by overflow) so scrollIntoView works
  // regardless of accordion animation state.
  useEffect(() => {
    setOpenGroups((prev) => {
      // Route with no matching nav group → collapse everything (still honours
      // "navigation collapses to the active group only"; here there's none).
      if (!activeGroup) return prev.size === 0 ? prev : new Set()
      // Otherwise keep only the active group open. size===1 guard skips a
      // redundant update when already active-only.
      return prev.size === 1 && prev.has(activeGroup) ? prev : new Set([activeGroup])
    })
    if (!activeGroup) return
    requestAnimationFrame(() => {
      document.querySelector("[data-nav-active='true']")?.scrollIntoView({ block: "nearest", behavior: "smooth" })
    })
  }, [pathname, activeGroup, activeBase])

  const toggleGroup = (group: string) => {
    // Manual open/close. Allowed to open extra groups on top of the active one;
    // the route-change effect collapses back to active-only on the next navigation.
    setOpenGroups((prev) => {
      const next = new Set(prev)
      if (next.has(group)) next.delete(group)
      else next.add(group)
      return next
    })
  }
  // A narrow screen keeps the folded column; «Menyu» opens the whole menu over the page (a drawer) and it closes again
  // on the next page, on Esc and on a press beside it (owner 2026-12-20: the «D» on top never opened the panel).
  const [drawerOpen, setDrawerOpen] = useState(false)
  const drawer = isNarrowViewport && drawerOpen
  const effectiveCollapsed = isNarrowViewport ? !drawerOpen : collapsed
  const expandMenu = () => (isNarrowViewport ? setDrawerOpen(true) : setCollapsed(false))
  const foldMenu = () => (isNarrowViewport ? setDrawerOpen(false) : setCollapsed(true))
  useEffect(() => setDrawerOpen(false), [pathname, isNarrowViewport])
  useEffect(() => {
    if (!drawer) return
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setDrawerOpen(false) }
    document.addEventListener("keydown", escape)
    return () => document.removeEventListener("keydown", escape)
  }, [drawer])

  // What a menu entry's own badge counts — the same numbers the entries show; the folded sidebar and a closed group
  // carry a dot when any entry under them has one (mock «Панель с иконками модулей», owner 2026-12-20).
  const itemBadge = (href: string): number => {
    switch (href) {
      case "/tickets": return newTicketCount
      case "/inbox/web-chat": return webChatUnread
      case "/inbox": return inboxNotifCount
      case "/signatures": return mySignatures
      case "/requests": return myRequests
      case "/sequences": return sequenceTouches.due
      case "/mtm/planograms": return planogramPhotos
      case "/mtm/requests": return agentRequests
      default: return 0
    }
  }
  const groupHasBadge = (group: string) => (sidebarItemsByGroup.get(group) ?? []).some((item) => itemBadge(item.href) > 0)

  // Folded, the sidebar is a column of module tiles; a tile opens its group's entries beside it (a flyout), so on a
  // narrow screen, where the sidebar is always folded, every entry is still a tap away.
  const [flyout, setFlyout] = useState<{ group: string; top: number; left: number } | null>(null)
  const flyoutRef = useRef<HTMLDivElement>(null)
  const flyoutTile = useRef<HTMLElement | null>(null)
  const openFlyout = (group: string, tile: HTMLElement) => {
    if (flyout?.group === group) return setFlyout(null)
    flyoutTile.current = tile
    const rect = tile.getBoundingClientRect()
    const asideRight = tile.closest("aside")?.getBoundingClientRect().right ?? rect.right
    setFlyout({ group, top: Math.max(8, Math.min(rect.top, window.innerHeight - 260)), left: asideRight + 6 })
  }
  useEffect(() => setFlyout(null), [pathname, effectiveCollapsed])
  useEffect(() => {
    if (!flyout) return
    // the first entry takes the keyboard, so Tab and Enter work at once
    requestAnimationFrame(() => flyoutRef.current?.querySelector<HTMLElement>("a")?.focus({ preventScroll: true }))
    const away = (event: PointerEvent) => {
      const target = event.target as Node
      if (flyoutRef.current?.contains(target)) return
      if ((target as Element).closest?.("[data-testid='sidebar-module-tile']")) return
      setFlyout(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      setFlyout(null)
      flyoutTile.current?.focus()
    }
    document.addEventListener("pointerdown", away)
    document.addEventListener("keydown", escape)
    return () => {
      document.removeEventListener("pointerdown", away)
      document.removeEventListener("keydown", escape)
    }
  }, [flyout])

  const FlyoutIcon = moduleLineIcon(flyout ? navGroupModuleId(flyout.group) : null)

  const toggleSupportSection = (section: SupportNavSection) => {
    setOpenSupportSections((previous) => {
      const next = new Set(previous)
      if (next.has(section) && activeSupportSection !== section) next.delete(section)
      else next.add(section)
      return next
    })
  }
  // With the folders listed under it, «all boards» is lit only on the list
  // itself; on a board the board's own row carries the mark.
  const boardTreeShown = !effectiveCollapsed && openGroups.has("Boards")
  // An entry's own number, at the end of its line: red where a customer is waiting or something is late.
  const renderBadge = (href: string) => {
    const count = itemBadge(href)
    if (count <= 0) return null
    const red = href === "/tickets" || href === "/inbox" || (href === "/sequences" && sequenceTouches.overdue > 0)
    const mark = BADGE_MARKS[href]
    const title =
      href === "/signatures" ? t("signaturesBadge", { count })
      : href === "/requests" ? t("requestsBadge", { count })
      : href === "/sequences" ? t("sequenceTouchesBadge", { count, overdue: sequenceTouches.overdue })
      : href === "/mtm/planograms" ? t("planogramsBadge", { count })
      : undefined
    return (
      <span
        {...(mark ? { [mark]: "" } : {})}
        title={title}
        className={cn("ml-auto flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white", red ? "bg-red-500" : "bg-primary")}
      >
        {count > 99 ? "99+" : count}
      </span>
    )
  }
  // An entry is its name alone, hung on the line that runs down from its module; the page you are on carries the dot.
  const renderSidebarItem = (item: NavItem, inFlyout = false) => {
    const isActive = item.href === "/boards" && boardTreeShown ? pathname === "/boards" : isItemActive(item)
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        data-testid="sidebar-nav-item"
        data-nav-href={item.href}
        data-nav-active={isActive ? "true" : undefined}
        aria-current={isActive ? "page" : undefined}
        onClick={(event) => navigateRawHref(event, item.href)}
        className={cn(
          "relative flex min-h-9 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13.5px] leading-tight transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60",
          isActive ? "bg-white/[0.09] font-semibold text-white" : "text-white/65 hover:bg-white/[0.06] hover:text-white",
          isActive && !inFlyout && "before:absolute before:-left-[16.5px] before:top-1/2 before:h-2 before:w-2 before:-translate-y-1/2 before:rounded-full before:bg-[#FF9A5C]",
        )}
      >
        <span className="min-w-0 flex-1">{t(item.tKey)}</span>
        {renderBadge(item.href)}
      </Link>
    )
  }
  // StaffDrive's client bought one module: its pages stand as the menu itself, with their own icons, instead of one
  // group to open (mock docs/mockups/staffdrive-name).
  const renderStaffDriveItem = (item: NavItem) => {
    const isActive = isItemActive(item)
    const ItemIcon = item.icon
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        data-testid="sidebar-nav-item"
        data-nav-href={item.href}
        data-nav-active={isActive ? "true" : undefined}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "flex min-h-10 items-center gap-3 rounded-[11px] px-3 text-sm transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60",
          isActive ? PAGE_LIT : "text-white/80 hover:bg-white/[0.06] hover:text-white",
        )}
      >
        <ItemIcon className={cn("h-5 w-5 shrink-0", isActive ? "text-[#FF9A5C]" : "text-white/55")} strokeWidth={1.75} aria-hidden="true" />
        <span className="min-w-0 flex-1">{t(item.tKey)}</span>
        {renderBadge(item.href)}
      </Link>
    )
  }
  const renderGroup = (group: string) => {
    if (staff && group === "Personnel") {
      return <div key={group} data-testid="sidebar-staffdrive-pages" className="space-y-0.5">{(sidebarItemsByGroup.get(group) ?? []).map(renderStaffDriveItem)}</div>
    }
    const isOpen = openGroups.has(group)
    const isActiveGroup = group === activeGroup
    const moduleId = navGroupModuleId(group)
    const GroupIcon = moduleLineIcon(moduleId)
    return (
      <div key={group} className="mt-0.5">
        {/* Group header: the module's line icon and its name; the module of the page you are on is the lit one */}
        <button
          type="button"
          data-testid="sidebar-group-toggle"
          data-group={group}
          data-active={isActiveGroup ? "true" : undefined}
          aria-expanded={isOpen}
          onClick={() => toggleGroup(group)}
          className={cn(
            "flex min-h-10 w-full select-none items-center gap-3 rounded-[11px] px-3 text-left text-sm transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60",
            isActiveGroup
              ? "bg-gradient-to-r from-[#FF7A2F]/25 to-[#FF7A2F]/[0.07] font-bold text-white ring-1 ring-inset ring-[#FF9A5C]/35"
              : cn("font-medium text-white/80 hover:bg-white/[0.06] hover:text-white", isOpen && "bg-white/[0.05] text-white"),
          )}
        >
          <GroupIcon
            data-module-icon={moduleId ?? "module"}
            className={cn("h-5 w-5 shrink-0 transition-colors motion-reduce:transition-none", isActiveGroup ? "text-[#FF9A5C]" : "text-white/55")}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate">{groupName(group)}</span>
          {!isOpen && groupHasBadge(group) && (
            <span data-testid="sidebar-group-badge" className="h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
          )}
        </button>

        {/* Items — smooth CSS grid height animation */}
        <div
          className={cn(
            "grid transition-[grid-template-rows] duration-200 ease-in-out motion-reduce:transition-none",
            isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
          )}
        >
          <div className="overflow-hidden">
            <div className="mb-2 ml-[21px] mt-1 space-y-px border-l border-white/[0.14] pl-3">
              {group === "Support" ? (
                <div data-testid="support-navigation-sections" className="space-y-1">
                  {SUPPORT_NAV_SECTION_ORDER.map((section) => {
                    const sectionItems = (sidebarItemsByGroup.get(group) ?? []).filter((item) => item.supportSection === section)
                    if (sectionItems.length === 0) return null
                    const sectionOpen = openSupportSections.has(section) || activeSupportSection === section
                    return (
                      <section key={section} data-testid="support-navigation-section" data-section={section}>
                        <button
                          type="button"
                          data-testid="support-navigation-section-toggle"
                          data-section={section}
                          aria-expanded={sectionOpen}
                          onClick={() => toggleSupportSection(section)}
                          className="flex min-h-11 w-full items-center justify-between rounded-md px-2.5 py-1 text-[11px] font-medium text-white/55 outline-none transition-colors hover:bg-white/[0.05] hover:text-white/80 focus-visible:ring-2 focus-visible:ring-white/60 motion-reduce:transition-none"
                        >
                          <span>{t(`supportSections.${section}`)}</span>
                          <ChevronRight className={cn("h-3 w-3 transition-transform motion-reduce:transition-none", sectionOpen && "rotate-90")} aria-hidden="true" />
                        </button>
                        <div className={cn("grid transition-[grid-template-rows] duration-150 motion-reduce:transition-none", sectionOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                          <div className="space-y-px overflow-hidden">{sectionItems.map((item) => renderSidebarItem(item))}</div>
                        </div>
                      </section>
                    )
                  })}
                </div>
              ) : (sidebarItemsByGroup.get(group) ?? []).map((item, index, items) => (
                // Route & Field is the module's only menu: a thin line
                // between the parts of the working day, not a nested level.
                index > 0 && item.mtmSection && item.mtmSection !== items[index - 1].mtmSection ? (
                  <Fragment key={item.href}>
                    <hr data-testid="sidebar-section-divider" className="mx-2.5 my-1.5 border-white/[0.08]" />
                    {renderSidebarItem(item)}
                  </Fragment>
                ) : item.href === "/boards" ? (
                  <Fragment key={item.href}>
                    {renderSidebarItem(item)}
                    <SidebarBoardTree pathname={pathname} visible={boardTreeShown} />
                  </Fragment>
                // «Vaxtım» stands in the list under «all boards», beside «Mənim işlərim»;
                // folded to icons there is no such list, and it is an entry of its own.
                ) : item.href === "/boards/my-time" && boardTreeShown ? null : renderSidebarItem(item)
              ))}
            </div>
          </div>
        </div>
      </div>
    )
  }
  // ─────────────────────────────────────────────────────────────────────────

  return (
    <>
    {drawer && (
      <>
        {/* the page keeps its place under the open menu */}
        <div aria-hidden="true" className="w-16 shrink-0" />
        <div aria-hidden="true" data-testid="sidebar-drawer-scrim" className="fixed inset-0 z-[60] bg-black/45" onClick={() => setDrawerOpen(false)} />
      </>
    )}
    <aside
      data-testid="sidebar"
      data-drawer={drawer ? "open" : undefined}
      className={cn(
        "flex flex-col overflow-hidden bg-sidebar-bg backdrop-blur-xl transition-[width,padding] duration-200 motion-reduce:transition-none",
        // folded on a computer there is room for a name under each icon; a phone keeps the narrow column
        effectiveCollapsed ? "w-16 lg:w-[84px]" : drawer ? "w-64" : "w-16 lg:w-64",
        drawer && "fixed inset-y-0 left-0 z-[61] shadow-2xl",
      )}
    >
      {/* Header. Folded, it is one button that opens the menu — the «D» logo there led to the home page, and the arrow
          beside it did not fit the column, so pressing the top of the folded menu never opened it (owner 2026-12-20). */}
      {effectiveCollapsed ? (
        <div className="flex h-14 items-center justify-center border-b border-white/10">
          <button
            type="button"
            data-testid="sidebar-expand"
            onClick={expandMenu}
            aria-label={t("expand")}
            title={t("expand")}
            className="flex h-12 w-12 flex-col items-center justify-center gap-0.5 rounded-xl text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 motion-reduce:transition-none"
          >
            <PanelLeftOpen className="h-5 w-5" aria-hidden="true" />
            <span className="text-[10px] font-medium leading-none">{t("openMenu")}</span>
          </button>
        </div>
      ) : (
        <div className="flex h-14 items-center justify-between border-b border-white/10 px-4">
          {/* «/» — the proxy sends it to this organization's own start page (lib/tenant-landing.ts): «/dashboard» is the
              CRM's, and an organization without the CRM (Contracts alone) got «module off» from its own logo (2026-12-03) */}
          <Link href="/" aria-label={staff ? "StaffDrive" : "LeadDrive"} className="flex items-center gap-2 transition-opacity hover:opacity-80 motion-reduce:transition-none">
            {staff ? <StaffDriveLogo className="text-white" /> : <Logo size="sm" sidebar />}
          </Link>
          <button
            type="button"
            data-testid="sidebar-collapse"
            onClick={foldMenu}
            aria-label={t("collapse")}
            title={t("collapse")}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 motion-reduce:transition-none"
          >
            <PanelLeftClose className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Menu search — hidden when sidebar is collapsed (no room for input) */}
      {!effectiveCollapsed && (
        <div className="px-3 pt-3 pb-1">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/40 pointer-events-none" />
            <input
              data-testid="sidebar-search"
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setSearchQuery("")
                  searchInputRef.current?.blur()
                }
              }}
              placeholder={t("searchPlaceholder", { shortcut: shortcutLabel })}
              aria-label={t("searchPlaceholder", { shortcut: shortcutLabel })}
              className="h-11 w-full rounded-[10px] border border-white/[0.08] bg-white/[0.06] pl-8 pr-12 text-xs text-white/90 transition-colors placeholder:text-white/35 focus:border-white/20 focus:bg-white/[0.09] focus:outline-none motion-reduce:transition-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("")
                  searchInputRef.current?.focus()
                }}
                aria-label={t("searchClear")}
                className="absolute right-0 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded text-white/40 transition-colors hover:bg-white/10 hover:text-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 motion-reduce:transition-none"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Navigation — search mode shows flat results; otherwise the modules, each opening its entries. */}
      <nav className={cn("flex-1 overflow-y-auto sidebar-scroll", effectiveCollapsed ? "px-0.5 py-2 lg:px-1.5" : "p-2")}>
        {!sessionLoaded ? (
          <div className="space-y-2 px-1 pt-1" aria-busy="true">
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="h-8 animate-pulse rounded-lg bg-white/[0.06] motion-reduce:animate-none" />
            ))}
          </div>
        ) : searchResults !== null ? (
          searchResults.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-white/40">
              {t("searchNoResults")}
            </div>
          ) : (
            <div className="space-y-0.5">
              {searchResults.map((item) => {
                const isActive = isItemActive(item)
                const Icon = item.icon
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    data-testid="sidebar-search-result"
                    data-nav-href={item.href}
                    data-nav-active={isActive ? "true" : undefined}
                    aria-current={isActive ? "page" : undefined}
                    onClick={(event) => {
                      setSearchQuery("")
                      navigateRawHref(event, item.href)
                    }}
                    className={cn(
                      "relative flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors duration-150 motion-reduce:transition-none",
                      isActive ? "bg-white/[0.09] font-semibold text-white" : "text-white/65 hover:bg-white/[0.06] hover:text-white",
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", isActive ? NAV_ACTIVE_ICON : "text-white/45")} strokeWidth={1.75} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{t(item.tKey)}</span>
                    {/* Badge parity with the menu itself — searching for "tickets" must still surface unread counts. */}
                    {renderBadge(item.href)}
                    {/* the module the page belongs to, by its short name: the page's own name needs the room */}
                    <span className="max-w-[40%] shrink-0 truncate text-[11px] text-white/40" title={groupName(item.group)} data-testid="sidebar-search-result-module">
                      {shortGroupName(item.group)}
                    </span>
                  </Link>
                )
              })}
            </div>
          )
        ) : effectiveCollapsed ? (
          // Folded: one line icon per module with its short name under it; the module the page is in is the lit one.
          // An icon opens its entries beside it.
          <div className="flex flex-col items-stretch gap-0.5" data-testid="sidebar-module-rail">
            {groups.map((group) => {
              const name = groupName(group)
              const isActiveGroup = group === activeGroup
              const moduleId = navGroupModuleId(group)
              const RailIcon = moduleLineIcon(moduleId)
              // StaffDrive's menu is Personnel's own pages, folded too.
              if (staff && group === "Personnel") return (sidebarItemsByGroup.get(group) ?? []).map((item) => {
                const isActive = isItemActive(item)
                const PageIcon = item.icon
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    data-testid="sidebar-page-tile"
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 text-center text-[9px] font-semibold leading-tight tracking-tight [overflow-wrap:anywhere] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 motion-reduce:transition-none lg:text-[10px]",
                      isActive ? PAGE_LIT : "text-white/70 hover:bg-white/[0.06] hover:text-white",
                    )}
                  >
                    <PageIcon className={cn("h-[21px] w-[21px] shrink-0", isActive ? "text-[#FF9A5C]" : "text-white/60")} strokeWidth={1.75} aria-hidden="true" />
                    {t(item.tKey)}
                  </Link>
                )
              })
              return (
                <Fragment key={group}>
                  {group === WALL_SETTINGS_GROUP && groups.length > 1 && <hr className="mx-2 my-1 border-white/10" />}
                  <button
                    type="button"
                    data-testid="sidebar-module-tile"
                    data-group={group}
                    data-active={isActiveGroup ? "true" : undefined}
                    aria-label={name}
                    title={name}
                    aria-haspopup="true"
                    aria-expanded={flyout?.group === group}
                    onClick={(event) => openFlyout(group, event.currentTarget)}
                    className={cn(
                      "relative flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] font-semibold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 motion-reduce:transition-none lg:text-[11px]",
                      isActiveGroup
                        ? "bg-gradient-to-b from-[#FF7A2F]/25 to-[#FF7A2F]/[0.08] text-white ring-1 ring-inset ring-[#FF9A5C]/35"
                        : cn("text-white/65 hover:bg-white/[0.06] hover:text-white", flyout?.group === group && "bg-white/[0.08] text-white"),
                    )}
                  >
                    <RailIcon
                      data-module-icon={moduleId ?? "module"}
                      className={cn("h-[21px] w-[21px] shrink-0", isActiveGroup ? "text-[#FF9A5C]" : "text-white/60")}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span data-testid="sidebar-module-name" className="max-w-full truncate">{shortGroupName(group)}</span>
                    {groupHasBadge(group) && (
                      <span data-testid="sidebar-module-badge" className="absolute right-3 top-1 h-2 w-2 rounded-full bg-red-500 lg:right-5" />
                    )}
                  </button>
                </Fragment>
              )
            })}
          </div>
        ) : (
          <>
            {groupOrder.blocks.map(({ block, groups: blockGroups }) => (
              <Fragment key={block ?? "unnamed"}>
                {/* a company with many modules reads the menu by the wall's blocks */}
                {captions && block && (
                  <div data-testid="sidebar-block-caption" className="px-3 pb-1 pt-4 text-[11px] font-semibold tracking-wide text-white/40 first:pt-1">
                    {tw(`blocks.${block}`)}
                  </div>
                )}
                {blockGroups.map(renderGroup)}
              </Fragment>
            ))}
            {groupOrder.settings && (
              <div className={cn(groupOrder.blocks.length > 0 && "mt-3 border-t border-white/10 pt-2")}>{renderGroup(WALL_SETTINGS_GROUP)}</div>
            )}
          </>
        )}
      </nav>
      {flyout && effectiveCollapsed && typeof document !== "undefined" && createPortal(
        <div
          ref={flyoutRef}
          role="menu"
          aria-label={groupName(flyout.group)}
          data-testid="sidebar-module-flyout"
          data-group={flyout.group}
          className="bg-sidebar-bg fixed z-[70] w-64 overflow-y-auto rounded-xl border border-white/10 p-2 shadow-2xl"
          style={{ top: flyout.top, left: flyout.left, maxHeight: `calc(100vh - ${flyout.top + 8}px)` }}
        >
          <div className="mb-1 flex items-center gap-2.5 border-b border-white/[0.08] px-2.5 pb-2 pt-1.5">
            <FlyoutIcon className={cn("h-5 w-5 shrink-0", flyout.group === activeGroup ? "text-[#FF9A5C]" : "text-white/60")} strokeWidth={1.75} aria-hidden="true" />
            <b className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{groupName(flyout.group)}</b>
          </div>
          <div className="space-y-px">{(sidebarItemsByGroup.get(flyout.group) ?? []).map((item) => renderSidebarItem(item, true))}</div>
        </div>,
        document.body,
      )}
    </aside>
    </>
  )
}
