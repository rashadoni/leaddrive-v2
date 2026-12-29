"use client"

import { Hint, HintValue } from "@/components/hint"
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { formatDateTime, formatTime } from "@/lib/format-date"
import { mtmWorkdayBreakSummary } from "@/lib/mtm/workday-break-summary"
import { mtmStatusLabel } from "@/lib/mtm/status-labels"
import { agentDeletionReasons } from "@/lib/mtm/agent-deletion-reasons"
import { useMtmApiError } from "@/components/mtm/use-mtm-api-error"
import { useMtmFeature } from "@/hooks/use-mtm-org-settings"
import { MTM_AGENT_APP_ACTIVE_WINDOW_MS } from "@/lib/mtm/agent-card-activity"
import { buildMtmAgentHierarchy, flattenMtmAgentTeam, isMtmLeaderRole, mtmAgentMatchesSearch, mtmAgentTeamTotal, type MtmAgentTeam } from "@/lib/mtm/agent-hierarchy"
import { MtmPageHeader } from "@/components/mtm/page-header"
import { MtmFilterBar, MtmFilterSearch, MtmFilterSelect } from "@/components/mtm/filter-bar"
import { MtmAgentForm } from "@/components/mtm/agent-form"
import { ConfirmDialog, DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Plus, Pencil, Trash2, MoreHorizontal, Users, Download, Phone, MessageCircle, Smartphone, BellOff, History, MapPinned, X, Filter, AlertCircle, LayoutGrid, List, UsersRound, ChevronRight } from "lucide-react"
import { mtmChipClass, mtmTabClass } from "@/components/mtm/calm-classes"
import { MtmWord } from "@/components/mtm/button-word"

const roleColors: Record<string, string> = {
  ADMIN: "text-foreground",
  MANAGER: "text-muted-foreground",
  SUPERVISOR: "text-foreground",
  AGENT: "text-muted-foreground",
}
const statusColors: Record<string, string> = {
  ACTIVE: "text-emerald-700 dark:text-emerald-300",
  INACTIVE: "bg-muted text-muted-foreground",
  SUSPENDED: "text-red-700 dark:text-red-300",
}
// One freshness window for the "online" dot/counter and the app badge
// (review of #209: 10 min here and 15 min on the badge disagreed).
const ONLINE_WINDOW_MS = MTM_AGENT_APP_ACTIVE_WINDOW_MS
// Cards or a compact list; a per-viewer convenience, so localStorage is enough.
const VIEW_STORAGE_KEY = "mtm-agents-view"
// Page through the list; bounded so a runaway total cannot loop for ever.
const AGENTS_PAGE_SIZE = 200
const AGENTS_MAX_PAGES = 10
type AgentsView = "cards" | "list"

export default function MtmAgentsPage() {
  const { data: session } = useSession()
  const t = useTranslations("mtmAgents")
  const tf = useTranslations("mtmFilters")
  const locale = useLocale()
  const ts = useTranslations("mtmStatus")
  const explainError = useMtmApiError()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  // One employee in focus, from a link or the card menu. The visits page
  // does not filter by employee, so "show me this person" lives here.
  const focusAgentId = searchParams.get("agentId")?.trim() || ""
  const [agents, setAgents] = useState<any[]>([])
  const [loadError, setLoadError] = useState("")
  const [loading, setLoading] = useState(true)
  const [formOpen, setFormOpen] = useState(false)
  const [editData, setEditData] = useState<any>(undefined)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteItem, setDeleteItem] = useState<any>(null)
  // An employee with work history cannot be deleted; the refusal turns into
  // the offer that does what the manager came for — take them out of work.
  const [keptItem, setKeptItem] = useState<{ id: string; name: string; status: string } | null>(null)
  const [keptReasons, setKeptReasons] = useState<string[]>([])
  const [search, setSearch] = useState("")
  const [activeFilter, setActiveFilter] = useState("all")
  const [sortBy, setSortBy] = useState("activity")
  const [view, setView] = useState<AgentsView>("cards")
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(VIEW_STORAGE_KEY)
      if (stored === "cards" || stored === "list") setView(stored)
    } catch { /* storage blocked: stay on cards */ }
  }, [])
  const changeView = (next: AgentsView) => {
    setView(next)
    try { window.localStorage.setItem(VIEW_STORAGE_KEY, next) } catch { /* not remembered, still switched */ }
  }
  const orgId = session?.user?.organizationId
  // The employee's own section is a list of their clients, so it is offered
  // only where the organization keeps field contacts switched on.
  const clientSections = useMtmFeature(session?.user, "fieldContactsEnabled").enabled
  // Opening an employee leads to their section; without it, to their GPS history as before.
  const agentHref = (agent: { id: string }) => clientSections
    ? `/mtm/agents/${encodeURIComponent(agent.id)}`
    : `/mtm/map?mode=history&agentId=${encodeURIComponent(agent.id)}`
  const agentHrefTitle = clientSections ? t("openSection") : t("actionHistory")

  const fetchAgents = async () => {
    try {
      // The list API caps a page at 200. One page used to be the whole page:
      // in a bigger organization managers past 200 never loaded, their teams
      // looked leaderless and search could not find them (review of #214).
      const headers = orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>
      const loaded: any[] = []
      for (let page = 1; page <= AGENTS_MAX_PAGES; page++) {
        const res = await fetch(`/api/v1/mtm/agents?limit=${AGENTS_PAGE_SIZE}&page=${page}`, { headers })
        const r = await res.json().catch(() => null)
        if (!res.ok || !r?.success) {
          setLoadError(explainError(r, res.status))
          return
        }
        const batch = r.data.agents || []
        loaded.push(...batch)
        if (batch.length < AGENTS_PAGE_SIZE || loaded.length >= (r.data.total ?? 0)) break
      }
      setLoadError("")
      setAgents(loaded)
    } catch {
      setLoadError(explainError(null))
    } finally { setLoading(false) }
  }
  useEffect(() => { fetchAgents() }, [orgId])

  const now = Date.now()
  // The newest mobile signal the server computed for the badge (GPS point or
  // lastSeenAt), so the dot and the badge read the same fact.
  const seenMs = (a: any) => {
    const at = a.app?.lastSignalAt ?? a.lastSeenAt
    return at ? now - new Date(at).getTime() : Infinity
  }
  const isOnline = (a: any) => seenMs(a) <= ONLINE_WINDOW_MS
  // A break and a dead phone both stop GPS; only one of them is a reason to
  // call the rep. The workday's own state answers that, so it goes first and
  // "last seen" stays for the case where nothing else explains the silence.
  const presenceText = (a: any): { text: string; tone: "working" | "paused" | "quiet" } => {
    const presence = a?.presence
    // Through the shared helper, not toLocaleTimeString: the C2 gate exists
    // because the root-locale fallback cannot be trusted to give Azerbaijani
    // the 24-hour clock it needs.
    const at = (value: string | null) => (value ? formatTime(value, locale) : "")
    if (presence?.kind === "paused") {
      return { text: presence.since ? t("presencePausedSince", { time: at(presence.since) }) : t("presencePaused"), tone: "paused" }
    }
    if (presence?.kind === "finished") {
      if (presence.autoClosed) return { text: presence.at ? t("presenceFinishedAutoAt", { time: at(presence.at) }) : t("presenceFinishedAuto"), tone: "quiet" }
      return { text: presence.at ? t("presenceFinishedAt", { time: at(presence.at) }) : t("presenceFinished"), tone: "quiet" }
    }
    // A field manager sees when the agent started; whether the phone is still
    // reporting stays next to it, because only a running shift makes silence mean something.
    if (presence?.kind === "working" && presence.since) {
      return { text: `${t("presenceWorkingSince", { time: at(presence.since) })} · ${lastSeenText(a)}`, tone: isOnline(a) ? "working" : "quiet" }
    }
    // Отсутствие записи рабочего дня НЕ объясняет молчание, поэтому оно не
    // должно перебивать живую точку. Записи закономерно нет у руководителей и
    // супервайзеров — они делятся геопозицией другим механизмом, который смены
    // не создаёт, — и у любого агента после полуночи: день не закрывается сам,
    // второй начать нельзя, а точки продолжают писаться в старую запись.
    // Свежая точка — это факт; «день не начат» — вывод из отсутствия строки,
    // и факт сильнее вывода. Иначе счётчик «Онлайн» в шапке считает по GPS и
    // показывает троих, пока все три карточки уверяют, что никто не начинал.
    if (presence?.kind === "not-started" && !isOnline(a)) {
      return { text: t("presenceNotStarted"), tone: "quiet" }
    }
    return { text: lastSeenText(a), tone: isOnline(a) ? "working" : "quiet" }
  }

  const lastSeenText = (a: any) => {
    const ms = seenMs(a)
    if (!isFinite(ms)) return t("neverSeen")
    if (ms <= ONLINE_WINDOW_MS) return t("online")
    const min = Math.floor(ms / 60000)
    if (min < 60) return `${min} ${t("agoMin")}`
    const h = Math.floor(min / 60)
    if (h < 24) return `${h} ${t("agoHour")}`
    return `${Math.floor(h / 24)} ${t("agoDay")}`
  }
  // «Tətbiqdən siqnal yoxdur» on an agent who worked all day read as a phone that never reported (audit
  // 2026-12-28): a quiet app says when it was last heard from.
  const quietText = (lastSignalAt: string | null) => {
    if (!lastSignalAt) return t("appQuiet")
    const min = Math.max(0, Math.floor((now - new Date(lastSignalAt).getTime()) / 60000))
    const ago = min < 60 ? `${min} ${t("agoMin")}` : min < 24 * 60 ? `${Math.floor(min / 60)} ${t("agoHour")}` : `${Math.floor(min / 1440)} ${t("agoDay")}`
    return t("appQuietSince", { ago })
  }
  const setFocusAgent = (id: string) => {
    const params = new URLSearchParams(searchParams.toString())
    if (id) params.set("agentId", id)
    else params.delete("agentId")
    const query = params.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }
  const focusAgent = focusAgentId ? agents.find(a => a.id === focusAgentId) : null
  const digits = (p?: string) => (p || "").replace(/[^\d+]/g, "")

  const filtered = agents.filter(a => {
    if (focusAgentId && a.id !== focusAgentId) return false
    if (activeFilter === "online") { if (!isOnline(a)) return false }
    else if (activeFilter === "managers") { if (!isMtmLeaderRole(a.role)) return false }
    else if (activeFilter !== "all" && a.status !== activeFilter) return false
    if (search && !mtmAgentMatchesSearch(a, search)) return false
    return true
  }).sort((a, b) => {
    switch (sortBy) {
      case "name_asc": return (a.name || "").localeCompare(b.name || "")
      case "name_desc": return (b.name || "").localeCompare(a.name || "")
      case "role": return (a.role || "").localeCompare(b.role || "")
      case "status": return (a.status || "").localeCompare(b.status || "")
      case "lastSeen": return seenMs(a) - seenMs(b)
      case "activity": return (b.activity?.visits || 0) - (a.activity?.visits || 0)
      default: return 0
    }
  })

  const statusCounts: Record<string, number> = {}
  for (const a of agents) statusCounts[a.status] = (statusCounts[a.status] || 0) + 1
  const totalOnline = agents.filter(isOnline).length
  const totalManagers = agents.filter(a => a.role === "MANAGER" || a.role === "SUPERVISOR").length

  // Teams, not name buckets (prod 2026-09-15): a manager heads their own team
  // instead of sinking into "no manager". Rules live in agent-hierarchy.ts.
  const hierarchy = buildMtmAgentHierarchy(filtered, agents)
  if (sortBy === "activity") {
    const visits = (agent: any) => agent.activity?.visits || 0
    hierarchy.teams.sort((left, right) => mtmAgentTeamTotal(right, visits) - mtmAgentTeamTotal(left, visits))
  }
  // Under the managers filter everyone left over is a leader with no team —
  // "no manager assigned" would say the wrong thing about them.
  const unassignedLabel = activeFilter === "managers" ? t("leadersWithoutTeam") : t("unassignedGroup")

  async function confirmDelete() {
    if (!deleteItem) return
    const res = await fetch(`/api/v1/mtm/agents/${deleteItem.id}`, { method: "DELETE", headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string> })
    if (!res.ok) {
      const body = await res.json().catch(() => null) as { code?: string; data?: { kinds?: unknown } } | null
      // Prod 2026-10-06: the dialog printed «Invalid `prisma.mtmAgent.deleteMany()`
      // invocation: Foreign key constraint violated…». A refusal is shown in
      // the reader's words; «has history» is not an error to read and close but
      // a different action to offer.
      if (res.status === 409 && ["MTM_AGENT_HAS_HISTORY", "WORKFORCE_RETENTION_BLOCKED", "MTM_AGENT_DELETE_DEPENDENCY"].includes(body?.code ?? "")) {
        setKeptReasons(agentDeletionReasons(body?.code, body?.data?.kinds))
        setKeptItem(deleteItem)
        return
      }
      throw new Error(explainError(body, res.status))
    }
    fetchAgents()
  }

  async function confirmDeactivate() {
    if (!keptItem) return
    if (keptItem.status !== "ACTIVE") {
      // Keep the complete card, including its current number. Opening the
      // editor must never clear a phone or reactivate the employee itself.
      const card = agents.find(agent => agent.id === keptItem.id)
      if (card) { setEditData(card); setFormOpen(true) }
      return
    }
    const res = await fetch(`/api/v1/mtm/agents/${keptItem.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {}) },
      body: JSON.stringify({ status: "INACTIVE" }),
    })
    if (!res.ok) throw new Error(explainError(await res.json().catch(() => null), res.status))
    fetchAgents()
  }

  if (loading) return (
    <div className="space-y-6">
      <MtmPageHeader title={t("title")} description={t("subtitle")} help="mtm-agents" />
      <div className="animate-pulse space-y-4">
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">{[1, 2, 3, 4].map(i => <div key={i} className="h-24 bg-muted rounded-lg" />)}</div>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">{[1, 2, 3, 4, 5, 6].map(i => <div key={i} className="h-32 bg-muted rounded-lg" />)}</div>
      </div>
    </div>
  )

  // A5: два локальных списка вместо словаря стоили двух ошибок сразу.
  // Незнакомое значение печаталось как есть, а администратор показывался
  // менеджером — ADMIN и MANAGER вели на одну подпись.
  const roleLabel = (role: string) => mtmStatusLabel(ts, "role", role)
  const statusLabel = (value: string) => mtmStatusLabel(ts, "agentStatus", value)

  // Edit + "⋯" — the same controls on a card and on a list row.
  const renderActions = (agent: any) => (
    <div className="flex gap-1 shrink-0">
      <Button variant="ghost" size="sm" className="h-7 gap-1.5" aria-label={t("edit")} onClick={() => { setEditData(agent); setFormOpen(true) }}><Pencil className="h-3.5 w-3.5" /><MtmWord word="edit" /></Button>
      {/* C14: удаление уезжает в «⋯». Рядом с «изменить» оно стояло на
          расстоянии промаха от ежедневного действия, а отменить его
          нельзя. Тот же приём уже применён на «Визитах». */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-7 gap-1.5" aria-label={t("moreActions")}><MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" /><MtmWord word="more" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setFocusAgent(agent.id)}>
            <Filter className="mr-2 h-4 w-4" aria-hidden="true" />
            {t("focusAgent")}
          </DropdownMenuItem>
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => { setDeleteItem(agent); setDeleteOpen(true) }}>
            <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
            {t("delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )

  const renderContactLinks = (agent: any) => {
    const phone = digits(agent.phone)
    const historyHref = `/mtm/map?mode=history&agentId=${encodeURIComponent(agent.id)}`
    return (
      <div className="flex gap-1 shrink-0">
        {phone && <Hint text={t("hint.call")}><a href={`tel:${phone}`} aria-label={t("actionCall")} className="h-6 w-6 rounded flex items-center justify-center hover:bg-muted text-muted-foreground"><Phone className="h-3.5 w-3.5" /></a></Hint>}
        {phone && <Hint text={t("hint.message")}><a href={`https://wa.me/${phone.replace(/^\+/, "")}`} target="_blank" rel="noopener noreferrer" aria-label={t("actionMessage")} className="h-6 w-6 rounded flex items-center justify-center hover:bg-muted text-muted-foreground"><MessageCircle className="h-3.5 w-3.5" /></a></Hint>}
        <Hint text={t("hint.map")}><a href={`/mtm/map?agentId=${encodeURIComponent(agent.id)}`} aria-label={t("actionMap")} className="h-6 w-6 rounded flex items-center justify-center hover:bg-muted text-muted-foreground"><MapPinned className="h-3.5 w-3.5" /></a></Hint>
        <Hint text={t("hint.history")}><a href={historyHref} aria-label={t("actionHistory")} className="h-6 w-6 rounded flex items-center justify-center hover:bg-muted text-muted-foreground"><History className="h-3.5 w-3.5" /></a></Hint>
      </div>
    )
  }

  const presenceDot = (agent: any, presence: { text: string; tone: string }) => (
    <Hint text={`${presence.text} · ${lastSeenText(agent)}`}><span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card ${presence.tone === "working" ? "bg-green-500" : presence.tone === "paused" ? "bg-amber-500" : "bg-muted-foreground/40"}`} tabIndex={0} /></Hint>
  )
  const avatar = (agent: any, size: "sm" | "md") => {
    const box = size === "md" ? "h-10 w-10" : "h-8 w-8"
    return agent.avatar
      ? <img loading="lazy" decoding="async" src={agent.avatar} alt="" className={`${box} rounded-full object-cover`} />
      : <div className={`${box} rounded-full bg-primary/10 flex items-center justify-center text-primary font-semibold`}>{agent.name?.charAt(0)?.toUpperCase()}</div>
  }
  // `inTable`: a narrow column — the words wrap under each other instead of running over the action icons beside
  // them (audit 2026-12-28: «Tətbiqə daxil olmayıb» was drawn through the map and history icons).
  const appBadge = (app: { state: "active" | "quiet" | "never"; lastSignalAt: string | null } | undefined, inTable = false) => app ? (
    <Hint text={app.lastSignalAt ? `${t("appLastSignal", { time: formatDateTime(app.lastSignalAt, locale) })}. ${t("hint.appState")}` : t("hint.appState")}><span
      className={`text-xs px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${inTable ? "max-w-full text-left leading-tight" : "whitespace-nowrap"} ${app.state === "active" ? "text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}
      tabIndex={0}
      data-testid="mtm-agent-app-state"
    >
      <Smartphone className="h-2.5 w-2.5 shrink-0" />{app.state === "active" ? t("appActive") : app.state === "quiet" ? quietText(app.lastSignalAt) : t("appNever")}
    </span></Hint>
  ) : null

  // Equal-height cards (prod 2026-09-15, "what is this emptiness"): the card is
  // a column whose chip row grows and whose footer is pinned to the bottom, and
  // the grid stretches every row to the tallest card, so an extra
  // "notifications off" chip or a missing phone no longer shifts neighbours.
  const renderCard = (agent: any, team?: MtmAgentTeam<any>) => {
    const presence = presenceText(agent)
    const breaks = mtmWorkdayBreakSummary(agent?.breaks, new Date())
    const activity = agent.activity as { periodDays: number; visits: number; planFulfillment: number | null } | null | undefined
    const app = agent.app as { state: "active" | "quiet" | "never"; lastSignalAt: string | null; notificationsConnected: boolean } | undefined
    const leads = !!team && team.leader?.id === agent.id
    return (
      <div
        key={agent.id}
        data-testid={leads ? "mtm-agent-leader-card" : "mtm-agent-card"}
        className={`h-full rounded-lg border bg-card p-4 flex flex-col gap-3 ${leads ? "border-foreground/25 shadow-sm" : "border-border"}`}
      >
        <div className="flex items-start gap-3 min-h-[2.75rem]">
          <div className="relative h-10 w-10 shrink-0">
            {avatar(agent, "md")}
            {presenceDot(agent, presence)}
          </div>
          <div className="flex-1 min-w-0">
            <Hint text={agentHrefTitle}><Link href={agentHref(agent)} data-testid="mtm-agent-open" className={`text-sm truncate hover:underline block ${leads ? "font-semibold" : "font-medium"}`}>{agent.name}</Link></Hint>
            {breaks.count > 0 ? (
              // The segments, not just the state: two twenty-minute breaks and
              // one two-hour break read the same as "on a break" and are very
              // different days (A7 tail).
              <div className="text-xs text-muted-foreground" data-testid="mtm-agent-breaks">
                <HintValue text={t("hint.breaks")}>{t("breaksSummary", { count: breaks.count, minutes: breaks.minutes })}</HintValue>
              </div>
            ) : null}
            <div className={`text-xs truncate ${presence.tone === "working" ? "text-green-600 dark:text-green-400" : presence.tone === "paused" ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>{presence.text}</div>
          </div>
          {renderActions(agent)}
        </div>

        {/* Activity over the analytics "weekly" window: visits and plan
            fulfilment from the same route points analytics counts. No plan in
            the window is said as such, never printed as 0%. */}
        {activity ? (
          <div className="flex items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-xs" data-testid="mtm-agent-activity">
            <HintValue className="text-muted-foreground" text={t("hint.activity")}>{t("periodLastDays", { count: activity.periodDays })}</HintValue>
            <span className="font-semibold tabular-nums">{activity.visits}</span><span className="text-muted-foreground">{t("shortVisits")}</span>
            {activity.planFulfillment === null
              ? <span className="ml-auto text-muted-foreground">{t("planNone")}</span>
              : <span className="ml-auto"><span className="text-muted-foreground">{t("planFulfillment")}</span> <span className="font-semibold tabular-nums">{activity.planFulfillment}%</span></span>}
          </div>
        ) : null}

        {/* Badges: role · status · app — one wrapping row with a reserved height */}
        <div className="flex flex-1 flex-wrap content-start items-start gap-1.5 min-h-[2.75rem]">
          <span className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${leads ? "font-semibold " : ""}${roleColors[agent.role] || ""}`}>{roleLabel(agent.role)}</span>
          {leads && team ? <span className="text-xs px-2 py-0.5 rounded-full whitespace-nowrap text-muted-foreground" data-testid="mtm-agent-team-size">{t("teamSize", { count: team.size - 1 })}</span> : null}
          <span className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${statusColors[agent.status] || ""}`}>{statusLabel(agent.status)}</span>
          {appBadge(app)}
          {app && !app.notificationsConnected ? (
            <Hint text={t("hint.notificationsOff")}><span tabIndex={0} className="text-xs px-2 py-0.5 rounded-full inline-flex items-center gap-1 whitespace-nowrap bg-muted text-muted-foreground">
              <BellOff className="h-2.5 w-2.5" />{t("notificationsOff")}
            </span></Hint>
          ) : null}
        </div>

        {/* The way into the employee's section, in words: their clients, with the count when the server gave one. */}
        {clientSections ? (
          <Hint text={t("hint.clients")}>
            <Link href={agentHref(agent)} data-testid="mtm-agent-clients-link" className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-border px-3 text-sm font-medium hover:bg-muted">
              <span className="inline-flex min-w-0 items-center gap-1.5"><UsersRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="truncate">{typeof agent.clients === "number" ? t("clientsCount", { count: agent.clients }) : t("clients")}</span></span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </Hint>
        ) : null}

        {/* Contact + quick actions — a fixed-height footer at the bottom */}
        <div className="mt-auto flex h-8 items-center justify-between gap-2 border-t border-border pt-2">
          <span className="text-xs text-muted-foreground truncate">{agent.phone || agent.email || agent.userEmail || "—"}</span>
          {renderContactLinks(agent)}
        </div>
      </div>
    )
  }

  const cardGrid = "grid auto-rows-fr gap-3 grid-cols-[repeat(auto-fill,minmax(18rem,1fr))]"

  const teamHeader = (label: string, count: number, hint?: string, nested?: boolean) => (
    <div className="flex items-center gap-2 mb-2 min-w-0">
      <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <h3 className={`truncate text-xs font-semibold uppercase tracking-wide ${nested ? "text-muted-foreground" : "text-foreground/80"}`}>{label}</h3>
      <span className="text-xs px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground">{count}</span>
      {hint ? <span className="truncate text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  )

  // A team: the leader's card first, then direct reports; a report who leads a
  // team of their own is a nested sub-team here and nowhere else.
  const renderTeam = (team: MtmAgentTeam<any>, depth: number): ReactNode => {
    const cards = [...(team.leader ? [team.leader] : []), ...team.members]
    return (
      <section key={team.key} data-testid="mtm-agent-team" className={depth > 0 ? "border-l-2 border-border pl-3" : ""}>
        {teamHeader(team.label, team.size, team.leader ? undefined : t("leaderNotListed"), depth > 0)}
        {cards.length ? <div className={cardGrid}>{cards.map(agent => renderCard(agent, team))}</div> : null}
        {team.subteams.length ? <div className={`space-y-4 ${cards.length ? "mt-4" : ""}`}>{team.subteams.map(sub => renderTeam(sub, depth + 1))}</div> : null}
      </section>
    )
  }

  // Small teams (one or two cards, no sub-teams) share a row instead of each
  // leaving a wide blank strip in a three-column grid.
  const teamSlot = (team: MtmAgentTeam<any>) => {
    const cards = [...(team.leader ? [team.leader] : []), ...team.members]
    const small = team.subteams.length === 0 && cards.length <= 2
    if (!small) return <div key={team.key} className="basis-full min-w-0">{renderTeam(team, 0)}</div>
    return (
      <section key={team.key} data-testid="mtm-agent-team" className={`min-w-0 w-full ${cards.length === 2 ? "sm:flex-[2_1_36rem] sm:max-w-[60rem]" : "sm:flex-[1_1_18rem] sm:max-w-[30rem]"}`}>
        {teamHeader(team.label, team.size, team.leader ? undefined : t("leaderNotListed"))}
        <div className={`grid auto-rows-fr gap-3 ${cards.length === 2 ? "sm:grid-cols-2" : "grid-cols-1"}`}>
          {cards.map(agent => renderCard(agent, team))}
        </div>
      </section>
    )
  }

  // Compact list: one row per person, grouped the same way as the cards.
  // No horizontal scroll frame — secondary columns drop out on narrow screens.
  const renderRow = (agent: any, depth: number, leads: boolean, team?: MtmAgentTeam<any>) => {
    const presence = presenceText(agent)
    const activity = agent.activity as { visits: number; planFulfillment: number | null } | null | undefined
    const app = agent.app as { state: "active" | "quiet" | "never"; lastSignalAt: string | null } | undefined
    return (
      <tr key={agent.id} data-testid="mtm-agent-row" className={`border-t border-border ${leads ? "font-medium" : ""}`}>
        <td className="py-2 pr-2" style={{ paddingLeft: `${0.75 + Math.min(depth, 4) * 1.25}rem` }}>
          <div className="flex items-center gap-2 min-w-0">
            <div className="relative h-8 w-8 shrink-0">{avatar(agent, "sm")}{presenceDot(agent, presence)}</div>
            <div className="min-w-0">
              <Hint text={agentHrefTitle}><Link href={agentHref(agent)} className={`block truncate hover:underline ${leads ? "font-semibold" : "font-medium"}`}>{agent.name}</Link></Hint>
              <div className="flex flex-wrap items-center gap-1">
                <span className={`text-xs px-1.5 rounded-full ${roleColors[agent.role] || ""}`}>{roleLabel(agent.role)}</span>
                {leads && team ? <span className="text-xs text-muted-foreground">{t("teamSize", { count: team.size - 1 })}</span> : null}
              </div>
            </div>
          </div>
        </td>
        <td className="hidden lg:table-cell py-2 pr-2 text-xs text-muted-foreground truncate">{agent.manager?.name || "—"}</td>
        <td className={`py-2 pr-2 text-xs ${presence.tone === "working" ? "text-green-600 dark:text-green-400" : presence.tone === "paused" ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>{presence.text}</td>
        <td className="hidden md:table-cell py-2 pr-2 text-xs tabular-nums">{activity ? activity.visits : "—"}</td>
        <td className="hidden md:table-cell py-2 pr-2 text-xs tabular-nums">{activity ? (activity.planFulfillment === null ? <span className="text-muted-foreground">{t("planNone")}</span> : `${activity.planFulfillment}%`) : "—"}</td>
        {clientSections ? (
          <td className="hidden md:table-cell py-2 pr-2 text-xs tabular-nums">
            <Link href={agentHref(agent)} className="inline-flex min-h-9 items-center font-medium text-primary hover:underline" aria-label={typeof agent.clients === "number" ? t("clientsCount", { count: agent.clients }) : undefined}>{typeof agent.clients === "number" ? agent.clients : t("clients")}</Link>
          </td>
        ) : null}
        <td className="hidden xl:table-cell py-2 pr-2">{appBadge(app, true)}</td>
        <td className="hidden sm:table-cell py-2 pr-2">
          <div className="flex items-center gap-1 min-w-0">
            <span className="hidden xl:inline truncate text-xs text-muted-foreground max-w-[12rem]">{agent.phone || agent.email || agent.userEmail || "—"}</span>
            {renderContactLinks(agent)}
          </div>
        </td>
        <td className="py-2 pr-2 text-right">{renderActions(agent)}</td>
      </tr>
    )
  }
  const groupRow = (key: string, label: string, count: number, hint?: string) => (
    <tr key={`group-${key}`} className="border-t border-border bg-muted/40">
      <td colSpan={clientSections ? 9 : 8} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {label} <span className="ml-1 rounded-full bg-muted px-1.5 text-xs font-normal">{count}</span>
        {hint ? <span className="ml-2 text-xs font-normal normal-case">{hint}</span> : null}
      </td>
    </tr>
  )
  const renderList = () => (
    <div className="rounded-lg border border-border bg-card" data-testid="mtm-agents-list">
      {/* Horizontal only, per the MTM table rule; columns already drop out on
          narrow screens, and there is no vertical frame — one page scroll. */}
      <div className="overflow-x-auto">
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
            <th className="px-3 py-2 font-medium w-[45%] md:w-[28%]">{t("colName")}</th>
            <th className="hidden lg:table-cell py-2 pr-2 font-medium">{t("colManager")}</th>
            <th className="py-2 pr-2 font-medium">{t("colToday")}</th>
            <th className="hidden md:table-cell py-2 pr-2 font-medium">{t("colVisits7d")}</th>
            <th className="hidden md:table-cell py-2 pr-2 font-medium">{t("colPlan")}</th>
            {clientSections ? <th className="hidden md:table-cell py-2 pr-2 font-medium">{t("clients")}</th> : null}
            <th className="hidden xl:table-cell py-2 pr-2 font-medium">{t("colApp")}</th>
            <th className="hidden sm:table-cell py-2 pr-2 font-medium">{t("colContacts")}</th>
            <th className="py-2 pr-2 w-20"><span className="sr-only">{t("moreActions")}</span></th>
          </tr>
        </thead>
        <tbody>
          {hierarchy.teams.flatMap(team => [
            groupRow(team.key, team.label, team.size, team.leader ? undefined : t("leaderNotListed")),
            ...flattenMtmAgentTeam(team).map(row => renderRow(row.agent, row.depth, row.isLeader, row.team)),
          ])}
          {hierarchy.unassigned.length ? [
            groupRow("unassigned", unassignedLabel, hierarchy.unassigned.length),
            ...hierarchy.unassigned.map(agent => renderRow(agent, 0, false)),
          ] : null}
        </tbody>
      </table>
      </div>
    </div>
  )

  const toggleManagers = () => setActiveFilter(activeFilter === "managers" ? "all" : "managers")

  return (
    <div className="space-y-4">
      <MtmPageHeader
        title={`${t("title")} (${filtered.length})`}
        description={t("subtitle")}
        help="mtm-agents"
        actions={<>
          <Hint text={t("hint.export")}><Button variant="outline" size="sm" onClick={() => {
            const csv = ["Name,Email,Phone,Role,Status,LastSeen", ...filtered.map(a => `${a.name || ""},${a.email || ""},${a.phone || ""},${a.role || ""},${a.status || ""},${a.lastSeenAt || ""}`)].join("\n")
            const blob = new Blob([csv], { type: "text/csv" })
            const el = document.createElement("a"); el.href = URL.createObjectURL(blob); el.download = "field-agents.csv"; el.click()
          }}><Download className="h-4 w-4 mr-1" /> {t("export")}</Button></Hint>
          <Hint text={t("hint.add")}><Button onClick={() => { setEditData(undefined); setFormOpen(true) }}><Plus className="h-4 w-4 mr-1" /> {t("add")}</Button></Hint>
        </>}
      />

      {loadError ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-l-4 border-border border-l-amber-500 bg-card text-foreground dark:border-l-amber-500 px-4 py-3 text-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{loadError}</span>
        </div>
      ) : null}

      {/* Owner 2026-09-27: filters in one row. Four stat cards (one of them a
          hidden managers toggle), a row of status buttons and a row of search,
          order and view — now one row; the counts ride on the chips. */}
      <MtmFilterBar testId="mtm-agents-filters">
        <MtmFilterSearch value={search} onChange={setSearch} delayMs={150} placeholder={t("searchPlaceholder")} label={t("searchPlaceholder")} clearLabel={tf("clearSearch")} />
        {focusAgentId ? (
          <span className="inline-flex h-10 items-center gap-1 rounded-full border border-foreground pl-3 pr-1.5 text-sm font-semibold text-foreground" data-testid="mtm-agent-focus-chip">
            {t("focusChip", { name: focusAgent?.name ?? t("focusUnknown") })}
            <button type="button" className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-muted" onClick={() => setFocusAgent("")} aria-label={t("focusClear")}><X className="h-3.5 w-3.5" /></button>
          </span>
        ) : null}
        <div role="group" aria-label={tf("status")} className="flex flex-wrap gap-1">
          <Hint text={t("hint.filterAll")}><Button variant="outline" size="sm" className={`h-10 rounded-full ${mtmChipClass(activeFilter === "all")}`} onClick={() => setActiveFilter("all")}>{t("all")} ({agents.length})</Button></Hint>
          <Hint text={t("hint.filterOnline")}><Button variant="outline" size="sm" className={`h-10 rounded-full ${mtmChipClass(activeFilter === "online")}`} onClick={() => setActiveFilter("online")}>{t("filterOnline")} ({totalOnline})</Button></Hint>
          {(["ACTIVE", "INACTIVE", "SUSPENDED"] as const).map(s => (
            <Hint key={s} text={t("hint.filterStatus", { status: statusLabel(s) })}><Button variant="outline" size="sm" className={`h-10 rounded-full ${mtmChipClass(activeFilter === s)}`} onClick={() => setActiveFilter(s)}>{t(`filter${s.charAt(0) + s.slice(1).toLowerCase()}` as never)} ({statusCounts[s] || 0})</Button></Hint>
          ))}
          {/* The managers filter: click shows managers and supervisors, click again shows everyone. */}
          <Hint text={t("filterManagersHint")}>
            <button
              type="button"
              aria-pressed={activeFilter === "managers"}
              aria-describedby="mtm-agents-managers-tile-hint"
              data-testid="mtm-agents-managers-tile"
              onClick={toggleManagers}
              className={`inline-flex h-10 items-center rounded-full border px-3 text-sm font-medium transition-colors ${activeFilter === "managers" ? "crm-choice-selected text-foreground" : "border-border bg-card text-muted-foreground hover:bg-muted"}`}
            >
              <span id="mtm-agents-managers-tile-hint" className="sr-only">{t("filterManagersHint")}</span>
              {t("statManagers")} ({totalManagers})
            </button>
          </Hint>
        </div>
        <span className="ml-auto flex items-center gap-2">
          <Hint wrap text={t("hint.sort")}>
            <MtmFilterSelect label={tf("sort")} value={sortBy} emptyValue="activity" showValue clearable={false} allLabel={t("sortActivity")}
              options={[
                { value: "activity", label: t("sortActivity") },
                { value: "lastSeen", label: t("sortLastSeen") },
                { value: "name_asc", label: t("sortNameAsc") },
                { value: "name_desc", label: t("sortNameDesc") },
                { value: "role", label: t("sortRole") },
                { value: "status", label: t("sortStatus") },
              ]}
              onChange={setSortBy} />
          </Hint>
          <span className="inline-flex border-b border-border" role="group" aria-label={t("viewToggle")} data-testid="mtm-agents-view-toggle">
            <Hint text={t("hint.viewCards")}><Button variant="ghost" size="sm" className={mtmTabClass(view === "cards")} aria-pressed={view === "cards"} onClick={() => changeView("cards")}><LayoutGrid className="h-4 w-4 sm:mr-1" aria-hidden="true" /><span className="hidden sm:inline">{t("viewCards")}</span><span className="sr-only sm:hidden">{t("viewCards")}</span></Button></Hint>
            <Hint text={t("hint.viewList")}><Button variant="ghost" size="sm" className={mtmTabClass(view === "list")} aria-pressed={view === "list"} onClick={() => changeView("list")}><List className="h-4 w-4 sm:mr-1" aria-hidden="true" /><span className="hidden sm:inline">{t("viewList")}</span><span className="sr-only sm:hidden">{t("viewList")}</span></Button></Hint>
          </span>
        </span>
      </MtmFilterBar>

      {filtered.length === 0 ? (
        <div className="h-48 flex items-center justify-center text-muted-foreground border border-border rounded-lg bg-card">{loadError ? loadError : agents.length === 0 ? t("empty") : t("noResults")}</div>
      ) : view === "list" ? renderList() : (
        <div className="flex flex-wrap gap-x-3 gap-y-5">
          {hierarchy.teams.map(teamSlot)}
          {hierarchy.unassigned.length ? (
            <section className="basis-full min-w-0" data-testid="mtm-agents-unassigned">
              {teamHeader(unassignedLabel, hierarchy.unassigned.length)}
              <div className={cardGrid}>{hierarchy.unassigned.map(agent => renderCard(agent))}</div>
            </section>
          ) : null}
        </div>
      )}

      <MtmAgentForm open={formOpen} onOpenChange={setFormOpen} onSaved={fetchAgents} initialData={editData} orgId={orgId ? String(orgId) : undefined} />
      <DeleteConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={confirmDelete} title={t("delete")} itemName={deleteItem?.name}
        description={deleteItem ? t("deleteConfirm", { name: deleteItem.name }) : undefined} />
      <ConfirmDialog
        open={Boolean(keptItem)}
        onOpenChange={(open) => { if (!open) setKeptItem(null) }}
        onConfirm={confirmDeactivate}
        title={t("deleteKeptTitle")}
        description={keptItem ? [
          t(keptReasons.includes("dependency") ? "deleteLinkedBody" : keptItem.status === "ACTIVE" ? "deleteKeptBody" : "deleteKeptAlreadyInactive", { name: keptItem.name }),
          t("deleteKeptReasons", { reasons: keptReasons.map(reason => t(`deleteReason.${reason}`)).join(", ") }),
          ...(keptItem.status !== "ACTIVE" ? [t("deleteKeptPhoneHelp")] : []),
        ].join(" ") : undefined}
        confirmLabel={t(keptItem?.status === "ACTIVE" ? "deleteKeptAction" : "deleteKeptEdit")}
        confirmVariant="default"
      />
    </div>
  )
}
