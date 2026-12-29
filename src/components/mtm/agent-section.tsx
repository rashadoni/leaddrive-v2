"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { AlertCircle, ArrowLeft, History, Info, ListFilter, MapPinned, Pencil, Search, Star, UserPlus, UsersRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { MtmContactExplorer, type MtmContactExplorerAgentScope } from "@/components/mtm/contact-explorer"
import { MtmAgentAttachByPlace } from "@/components/mtm/agent-attach-by-place"
import { MtmAgentOwnByPlace } from "@/components/mtm/agent-own-by-place"
import { MtmAgentForm, type MtmAgentFormData } from "@/components/mtm/agent-form"
import { MtmAgentTodayCard } from "@/components/mtm/agent-today-card"
import { useMtmApiError } from "@/components/mtm/use-mtm-api-error"
import { mtmStatusLabel } from "@/lib/mtm/status-labels"
import { MTM_TAB_ROW, mtmTabClass } from "@/components/mtm/calm-classes"
import { MtmAgentEvaluations, useAgentEvaluations } from "@/components/mtm/visit-evaluation-views"

type SectionAgent = MtmAgentFormData & {
  id: string
  name: string
  role: string
  status: string
  phone: string | null
  email: string | null
  manager: { id: string; name: string } | null
  team: { id: string; name: string } | null
}

type SectionView = MtmContactExplorerAgentScope["view"]

/**
 * One employee's own section: every client assigned to them with the same
 * data the Clients page shows, and the two things a manager came here for —
 * attach clients to this employee and detach them (owner, 2026-10-02).
 *
 * Until now both actions lived only on the Clients page: filter by the
 * responsible employee, tick, choose the employee again in a dialog. Opening
 * an employee led to their GPS history and nowhere near their clients.
 *
 * Attaching opens on the agent card's picker — specialty → city → district →
 * ticks (owner, 2026-10-16: «да, сюда тоже»); the whole list with its search
 * stays one press away for a client looked up by name. «Редактировать агента»
 * opens the same card as the list of agents, with its «Клиенты» tab.
 */
export function MtmAgentSection({ agentId }: { agentId: string }) {
  const t = useTranslations("mtmAgentSection")
  const tj = useTranslations("mtmJointVisit")
  const ta = useTranslations("mtmAgents")
  const ts = useTranslations("mtmStatus")
  const explainError = useMtmApiError()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const view: SectionView = searchParams.get("tab") === "attach" ? "candidates" : "assigned"
  // «Оценки руководителя» (joint visits, owner-approved mockup 2026-10-20).
  const ratingsOpen = searchParams.get("tab") === "ratings"
  const [forbidden, setForbidden] = useState(false)
  // Someone who may only look gets the list: the picker exists to assign.
  const attachBy: "place" | "list" = searchParams.get("find") === "list" || forbidden ? "list" : "place"
  // His own clients open on the tiles of his specialties (owner, 2026-11-11:
  // «пусть будет готовый фильтр уже из каких специальностей врачи назначены»);
  // the whole list is one press away, as on «attach».
  const ownBy: "place" | "list" = searchParams.get("find") === "list" || forbidden ? "list" : "place"
  const [agent, setAgent] = useState<SectionAgent | null>(null)
  const [editing, setEditing] = useState(false)
  const [reloads, setReloads] = useState(0)
  const [error, setError] = useState("")
  const [assignedTotal, setAssignedTotal] = useState<number | null>(null)
  const [changes, setChanges] = useState(0)
  // Only a field agent is rated: he is the one a manager goes to visits with.
  const evaluations = useAgentEvaluations(agentId, agent?.role === "AGENT")

  useEffect(() => {
    const controller = new AbortController()
    void fetch(`/api/v1/mtm/agents/${encodeURIComponent(agentId)}`, { headers: { Accept: "application/json" }, signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null) as { success?: boolean; data?: SectionAgent } | null
        if (controller.signal.aborted) return
        if (!response.ok || !body?.success || !body.data) {
          setError(response.status === 404 ? t("notFound") : explainError(body, response.status))
          return
        }
        setAgent(body.data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(explainError(null))
      })
    return () => controller.abort()
  }, [agentId, explainError, reloads, t])

  // On the attach tab, and on his own tab by specialty and place, the
  // employee's own list is not mounted, so nothing reports its size: ask for
  // the count directly, again after every change.
  const listMounted = view === "assigned" && ownBy === "list"
  useEffect(() => {
    if (listMounted) return
    const controller = new AbortController()
    const params = new URLSearchParams({ ownerAgentId: agentId, status: "ACTIVE", page: "1", limit: "1" })
    void fetch(`/api/v1/mtm/contacts?${params}`, { headers: { Accept: "application/json" }, signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null) as { success?: boolean; data?: { total?: number } } | null
        if (!controller.signal.aborted && response.ok && body?.success && typeof body.data?.total === "number") {
          setAssignedTotal(body.data.total)
        }
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [agentId, changes, listMounted])

  const replaceQuery = (params: URLSearchParams) => {
    const query = params.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }
  const openView = (next: SectionView | "ratings") => {
    const params = new URLSearchParams(searchParams.toString())
    // Each tab opens on its own default: «list» chosen on one is not the other's.
    params.delete("find")
    if (next === "candidates") params.set("tab", "attach")
    else if (next === "ratings") params.set("tab", "ratings")
    else params.delete("tab")
    replaceQuery(params)
  }
  const openAttachBy = (next: "place" | "list") => {
    const params = new URLSearchParams(searchParams.toString())
    if (next === "list") params.set("find", "list")
    else params.delete("find")
    replaceQuery(params)
  }
  const openOwnBy = (next: "place" | "list") => {
    const params = new URLSearchParams(searchParams.toString())
    if (next === "list") params.set("find", "list")
    else params.delete("find")
    replaceQuery(params)
  }
  const findBy = (current: "place" | "list", open: (next: "place" | "list") => void, testId: string) => forbidden ? null : (
    <div role="radiogroup" aria-label={t("attachHow")} className="inline-flex flex-wrap gap-1 rounded-full border border-border bg-muted/40 p-1" data-testid={testId}>
      {([["place", ListFilter, "attachByPlace"], ["list", Search, "attachBySearch"]] as const).map(([key, Icon, label]) => (
        <Hint key={key} text={t(view === "assigned"
          ? key === "place" ? "hint.ownByPlace" : "hint.ownBySearch"
          : key === "place" ? "hint.attachByPlace" : "hint.attachBySearch")}>
          <button
            type="button"
            role="radio"
            aria-checked={current === key}
            data-testid={`${testId.replace(/-how$/, "")}-by-${key}`}
            onClick={() => open(key)}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors ${current === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />{t(label)}
          </button>
        </Hint>
      ))}
    </div>
  )

  const onChanged = useCallback(() => setChanges((count) => count + 1), [])
  const scope = useMemo<MtmContactExplorerAgentScope | null>(() => agent ? {
    agent: { id: agent.id, name: agent.name, role: agent.role, status: agent.status },
    view,
    returnHref: view === "candidates" ? `${pathname}?tab=attach&find=list` : pathname,
    onTotal: view === "assigned" ? setAssignedTotal : undefined,
    onChanged,
  } : null, [agent, onChanged, pathname, view])

  const back = (
    <Button asChild variant="ghost" size="sm" className="min-h-11 -ml-2">
      <Link href="/mtm/agents"><ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("back")}</Link>
    </Button>
  )

  if (error) {
    return (
      <div className="space-y-4" data-testid="mtm-agent-section">
        {back}
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-l-4 border-border border-l-amber-500 bg-card text-foreground dark:border-l-amber-500 px-4 py-3 text-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{error}</span>
        </div>
      </div>
    )
  }
  if (!agent || !scope) {
    return (
      <div className="space-y-3" aria-busy="true" data-testid="mtm-agent-section">
        <div className="h-8 w-56 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
        <div className="h-40 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
      </div>
    )
  }

  // The server attaches clients to an active field employee only; say so here
  // instead of letting every selected client come back "excluded".
  const canReceiveClients = agent.role === "AGENT" && agent.status === "ACTIVE"
  const roleLabel = mtmStatusLabel(ts, "role", agent.role)
  const statusLabel = mtmStatusLabel(ts, "agentStatus", agent.status)
  // Tabs inside the page are words over a line, not a second filled pill (owner-approved colours, 2026-10-18).
  const tabClass = (active: boolean) => `inline-flex items-center gap-1.5 text-sm font-medium transition-colors ${mtmTabClass(active)}`

  return (
    <div className="space-y-4" data-testid="mtm-agent-section">
      {back}
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-lg font-semibold text-primary" aria-hidden="true">{agent.name.charAt(0).toUpperCase()}</div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold [overflow-wrap:anywhere]">{agent.name}</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {[roleLabel, statusLabel, agent.team?.name, agent.manager ? t("manager", { name: agent.manager.name }) : null].filter(Boolean).join(" · ")}
            </p>
            {agent.phone || agent.email ? <p className="mt-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">{[agent.phone, agent.email].filter(Boolean).join(" · ")}</p> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Hint text={t("hint.sectionEdit")}>
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setEditing(true)} data-testid="mtm-agent-edit">
              <Pencil className="mr-1.5 h-4 w-4" aria-hidden="true" />{ta("edit")}
            </Button>
          </Hint>
          <Hint text={t("hint.sectionMap")}>
            <Button asChild variant="outline" size="sm" className="min-h-11">
              <Link href={`/mtm/map?agentId=${encodeURIComponent(agent.id)}`}><MapPinned className="mr-1.5 h-4 w-4" aria-hidden="true" />{ta("actionMap")}</Link>
            </Button>
          </Hint>
          <Hint text={t("hint.sectionHistory")}>
            <Button asChild variant="outline" size="sm" className="min-h-11">
              <Link href={`/mtm/map?mode=history&agentId=${encodeURIComponent(agent.id)}`}><History className="mr-1.5 h-4 w-4" aria-hidden="true" />{ta("actionHistory")}</Link>
            </Button>
          </Hint>
        </div>
      </header>

      <MtmAgentTodayCard agentId={agent.id} />

      <div role="tablist" aria-label={t("tabs")} className={MTM_TAB_ROW}>
        <Hint text={t("hint.sectionAssigned")}>
          <button type="button" role="tab" aria-selected={view === "assigned" && !ratingsOpen} data-testid="mtm-agent-tab-assigned" className={tabClass(view === "assigned" && !ratingsOpen)} onClick={() => openView("assigned")}>
            <UsersRound className="h-4 w-4" aria-hidden="true" />
            {assignedTotal === null ? t("tabAssigned") : t("tabAssignedCount", { count: assignedTotal })}
          </button>
        </Hint>
        <Hint text={t("hint.sectionAttach")}>
          <button type="button" role="tab" aria-selected={view === "candidates"} data-testid="mtm-agent-tab-attach" className={tabClass(view === "candidates")} onClick={() => openView("candidates")}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            {t("tabAttach")}
          </button>
        </Hint>
        {agent.role === "AGENT" ? (
          <Hint text={tj("tabHint")}>
            <button type="button" role="tab" aria-selected={ratingsOpen} data-testid="mtm-agent-tab-ratings" className={tabClass(ratingsOpen)} onClick={() => openView("ratings")}>
              <Star className="h-4 w-4" aria-hidden="true" />
              {evaluations.data ? tj("tabCount", { count: evaluations.data.evaluated }) : tj("tab")}
            </button>
          </Hint>
        ) : null}
      </div>

      {ratingsOpen && agent.role === "AGENT" ? (
        <MtmAgentEvaluations state={evaluations} />
      ) : view === "candidates" && !canReceiveClients ? (
        <div className="flex items-start gap-2 rounded-xl border border-l-4 border-border border-l-sky-500 bg-card text-foreground dark:border-l-sky-500 p-4 text-sm" data-testid="mtm-agent-attach-unavailable">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">{t("attachUnavailableTitle")}</p>
            <p className="mt-1 opacity-80">{t("attachUnavailableBody", { name: agent.name, role: roleLabel, status: statusLabel })}</p>
          </div>
        </div>
      ) : view === "candidates" ? (
        <div className="space-y-3">
          {attachBy === "place" ? null : findBy(attachBy, openAttachBy, "mtm-agent-attach-how")}
          {attachBy === "place"
            ? <MtmAgentAttachByPlace agentId={agent.id} agentName={agent.name} onAttached={onChanged} onForbidden={() => setForbidden(true)} switcher={findBy(attachBy, openAttachBy, "mtm-agent-attach-how")} />
            : <MtmContactExplorer key={`${agent.id}-${view}`} agentScope={scope} />}
        </div>
      ) : (
        <div className="space-y-3">
          {ownBy === "place" ? null : findBy(ownBy, openOwnBy, "mtm-agent-own-how")}
          {ownBy === "place"
            ? <MtmAgentOwnByPlace agentId={agent.id} agentName={agent.name} onChanged={onChanged} onForbidden={() => setForbidden(true)} switcher={findBy(ownBy, openOwnBy, "mtm-agent-own-how")} />
            // The list says itself whose clients it shows and how to change that.
            : <MtmContactExplorer key={`${agent.id}-${view}`} agentScope={scope} />}
        </div>
      )}

      <MtmAgentForm
        open={editing}
        onOpenChange={setEditing}
        onSaved={() => {
          setReloads((count) => count + 1)
          onChanged()
        }}
        initialData={agent}
      />
    </div>
  )
}
