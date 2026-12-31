"use client"

/**
 * A team's page — Bordio's team space (owner, 2026-11-13): the open tasks of
 * the team's people from every board the viewer may see, and the team's
 * people. A team has no tasks of its own: a task lives on a board, the team
 * page gathers them. The same table as a board's «Siyahı», each row naming its
 * board; what a person may change is decided per task, as everywhere
 * (lib/tasks/task-ownership.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Check, Loader2, Pencil, X } from "lucide-react"
import { TaskPanel } from "@/components/tasks/task-panel/task-panel"
import { TeamMembersEditor, type TeamPerson } from "@/components/boards/team-members-editor"
import { TeamTaskTypesEditor } from "@/components/boards/team-task-types-editor"
import { TeamBoardsStrip, topBoardsOf, type TopBoard } from "@/components/boards/team-boards-strip"
import { InlineTasksTable, type InlineTask, type InlineUser } from "@/components/tasks/inline-tasks-table"
import { BOARD_TASKS_PAGE } from "@/lib/tasks/fetch-board-tasks"
import { fetchTaskOfList, listReads, mayHaveMadeAnother, putTask } from "@/lib/tasks/one-task-refresh"
import { boardListOrder } from "@/lib/tasks/board-list-order"
import { useTaskInAddress } from "@/lib/tasks/task-in-address"
import type { TeamDTO } from "@/lib/tasks/board-teams"

interface TeamTask {
  id: string
  title: string
  status: string
  boardColumnKey: string | null
  priority?: string | null
  type?: string | null
  eventType?: string | null
  category?: string | null
  dueDate?: string | null
  division?: { id: string; name: string; key: string; color: string | null } | null
  assignee?: { id: string; name: string; avatar?: string | null } | null
  collaborators?: { user: { id: string; name: string } }[]
  _count?: { comments?: number; checklist?: number }
}
// «types» — the admin's: the team's boards and its task types (lib/tasks/team-task-types.ts).
type View = "tasks" | "members" | "types"
const OPEN_GROUP = [{ key: "open", label: "" }]

export default function TeamPage() {
  const { teamId } = useParams<{ teamId: string }>()
  const t = useTranslations("boardTeams")
  const tTask = useTranslations("tasks")
  const tc = useTranslations("common")
  const locale = useLocale()
  const [team, setTeam] = useState<TeamDTO | null | undefined>(undefined) // undefined = reading, null = no such team
  const [canManage, setCanManage] = useState(false)
  const [teams, setTeams] = useState<TeamDTO[]>([])
  const [people, setPeople] = useState<TeamPerson[]>([])
  // The boards a team may own — its people work on them (lib/tasks/team-boards.ts); the admin's.
  const [topBoards, setTopBoards] = useState<TopBoard[]>([])
  // The admin renames the team here too (Nazrin, 2026-12-01); null = not renaming.
  const [teamName, setTeamName] = useState<string | null>(null)
  const [nameError, setNameError] = useState<"name" | "save" | null>(null)
  const [tasks, setTasks] = useState<TeamTask[]>([])
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<View>("tasks")
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  useTaskInAddress(openTaskId, setOpenTaskId)
  const [users, setUsers] = useState<InlineUser[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [sort, setSort] = useState("")

  const loadTeams = useCallback(async () => {
    const json = await fetch("/api/v1/tasks/teams", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    const list = (json?.data?.teams ?? []) as TeamDTO[]
    setTeams(list)
    setTeam(list.find((x) => x.id === teamId) ?? null)
    const manage = json?.data?.canManage === true
    setCanManage(manage)
    // The admin's «add to the team» list: every person of the organization.
    if (manage) {
      const [usersJson, boardsJson] = await Promise.all([
        fetch("/api/v1/users", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch("/api/v1/divisions", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ])
      setPeople(Array.isArray(usersJson?.data) ? (usersJson.data as TeamPerson[]) : [])
      setTopBoards(topBoardsOf(boardsJson?.data))
    }
  }, [teamId])
  useEffect(() => { void loadTeams() }, [loadTeams])
  const saveTeamName = async () => {
    const name = (teamName ?? "").trim()
    if (!team || !name || name === team.name) { setTeamName(null); return }
    setNameError(null)
    const res = await fetch(`/api/v1/tasks/teams/${encodeURIComponent(team.id)}`, {
      method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
    }).catch(() => null)
    if (!res?.ok) {
      const json = await res?.json().catch(() => null)
      setNameError(json?.code === "TEAM_NAME_TAKEN" ? "name" : "save")
      return
    }
    setTeamName(null)
    await loadTeams()
  }

  useEffect(() => {
    let alive = true
    fetch("/api/v1/users/assignable?module=boards", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive) setUsers(((j?.data ?? []) as { id: string; name: string }[]).map((u) => ({ id: u.id, name: u.name }))) })
      .catch(() => {})
    return () => { alive = false }
  }, [teamId])

  // Only the newest read is applied: an older answer must not undo an edit made after it began.
  const reads = useRef(0)
  const single = useRef(listReads<TeamTask>())
  const tasksRef = useRef(tasks)
  useEffect(() => { tasksRef.current = tasks }, [tasks])
  const loadTasks = useCallback(async (quiet = false) => {
    const read = ++reads.current
    const began = single.current.begin()
    if (!quiet) setLoading(true)
    try {
      const res = await fetch(`/api/v1/tasks?teamId=${encodeURIComponent(teamId)}&open=1&limit=${BOARD_TASKS_PAGE}`, { credentials: "include" })
      const json = res.ok ? await res.json() : null
      if (read === reads.current) setTasks(single.current.whole(began, (json?.data?.tasks ?? []) as TeamTask[]))
    } catch { /* the empty list says it */ } finally {
      if (read === reads.current) setLoading(false)
    }
  }, [teamId])
  useEffect(() => { void loadTasks() }, [loadTasks])
  // The card changed one task: that one is read again, not the team's list (one-task-refresh.ts).
  const refreshTask = useCallback(async (id: string) => {
    const answer = await single.current.one(id, () => fetchTaskOfList<TeamTask>(`teamId=${encodeURIComponent(teamId)}&open=1`, id))
    if (!answer) return
    const before = tasksRef.current.find((x) => x.id === id)
    setTasks((ts) => putTask(ts, id, answer.task))
    if (mayHaveMadeAnother(before, answer.task)) await loadTasks(true)
  }, [teamId, loadTasks])

  const statusLabels: Record<string, string> = {
    backlog: tTask("statusBacklog"), pending: tTask("statusTodo"), todo: tTask("statusTodo"),
    in_progress: tTask("statusInProgress"), testing: tTask("statusTesting"), review: tTask("statusReview"),
    done: tTask("statusCompleted"), completed: tTask("statusCompleted"), cancelled: tTask("statusCancelled"),
  }
  const priorityLabels: Record<string, string> = {
    urgent: tTask("priorityUrgent"), high: tTask("priorityHigh"), medium: tTask("priorityMedium"), low: tTask("priorityLow"),
    critical: tc("priorityCritical"),
  }
  const groups = useMemo(() => [{ ...OPEN_GROUP[0], label: t("openTasks") }], [t])
  const groupKeyOf = useCallback(() => "open", [])
  // The column picked in the header orders the list — src/lib/tasks/board-list-order.ts.
  const rows: InlineTask[] = useMemo(() => boardListOrder(tasks, sort, { locale }).map((x) => ({
    id: x.id, title: x.title, status: x.status, boardColumnKey: x.boardColumnKey ?? null, priority: x.priority ?? "medium",
    type: x.type ?? null, eventType: x.eventType ?? null, dueDate: x.dueDate ?? null,
    assignedTo: x.assignee?.id ?? null, assignee: x.assignee ?? null,
    collaborators: x.collaborators?.map((c) => c.user),
    relatedType: x.category ?? null, relatedName: null,
    _count: x._count,
    board: x.division ? { key: x.division.key, name: x.division.name, color: x.division.color } : null,
  })), [tasks, sort, locale])
  const update = useCallback(async (taskId: string, patch: Record<string, unknown>) => {
    // The task's own board decides its lane: the status moves it there.
    if (typeof patch.status === "string") patch = { ...patch, boardColumnKey: null }
    reads.current++
    try {
      await fetch(`/api/v1/tasks/${taskId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(patch),
      })
    } finally {
      void loadTasks(true)
    }
  }, [loadTasks])
  const remove = useCallback(async (taskId: string) => {
    reads.current++
    try { await fetch(`/api/v1/tasks/${taskId}`, { method: "DELETE", credentials: "include" }) } finally { void loadTasks(true) }
  }, [loadTasks])
  const toggle = (id: string) => setSelected((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleAll = () => setSelected((p) => (p.size === rows.length ? new Set<string>() : new Set(rows.map((x) => x.id))))

  if (team === undefined) {
    return <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("loading")}</p>
  }
  if (team === null) {
    return <p className="p-6 text-sm text-muted-foreground" data-testid="team-missing">{t("noSuchTeam")}</p>
  }

  return (
    <div className="space-y-3 px-5 pb-8 pt-3" data-testid="team-page">
      <div className="flex flex-wrap items-center gap-3">
        {teamName !== null ? (
          <span className="flex items-center gap-1.5">
            <input
              autoFocus
              aria-label={t("teamName")}
              data-testid="team-name-input"
              value={teamName}
              maxLength={80}
              onChange={(e) => setTeamName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void saveTeamName(); if (e.key === "Escape") { setTeamName(null); setNameError(null) } }}
              className="h-9 w-72 max-w-full rounded-md border border-input bg-background px-2.5 text-lg font-semibold"
            />
            <button type="button" aria-label={t("save")} data-testid="team-name-save" onClick={() => void saveTeamName()} className="flex h-9 w-9 items-center justify-center rounded-md hover:bg-muted"><Check className="h-4 w-4" /></button>
            <button type="button" aria-label={t("cancel")} onClick={() => { setTeamName(null); setNameError(null) }} className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <h1 className="text-xl font-semibold tracking-tight">{team.name}</h1>
            {canManage && (
              <button type="button" title={t("rename")} aria-label={`${t("rename")}: ${team.name}`} data-testid="team-rename" onClick={() => setTeamName(team.name)} className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                <Pencil className="h-4 w-4" />
              </button>
            )}
          </span>
        )}
        <span className="text-sm text-muted-foreground">{t("peopleCount", { count: team.members.length })}</span>
        {canManage && <Link href="/boards/teams" className="ml-auto text-sm text-muted-foreground underline hover:text-foreground">{t("manage")}</Link>}
      </div>
      {nameError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-sm text-destructive">{t(nameError === "name" ? "nameTaken" : "saveFailed")}</p>}
      <div data-crm-tabs="" className="flex items-center gap-1">
        {(canManage ? (["tasks", "members", "types"] as const) : (["tasks", "members"] as const)).map((v) => (
          <button key={v} type="button" data-crm-tab="" data-state={view === v ? "active" : "inactive"} data-testid={`team-tab-${v}`} onClick={() => setView(v)} className="rounded-t px-3 py-1.5 text-sm font-medium">
            {v === "tasks" ? t("tabTasks") : v === "members" ? t("tabMembers") : t("tabTypes")}
          </button>
        ))}
      </div>

      {view === "tasks" && (
        team.members.length === 0 ? (
          <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">{t("noMembers")}</p>
        ) : (
          <InlineTasksTable
            tasks={rows}
            loading={loading}
            customGroups={groups}
            groupKeyOf={groupKeyOf}
            selectedIds={selected}
            onToggleSelect={toggle}
            onToggleSelectAll={toggleAll}
            onUpdate={update}
            onDelete={remove}
            onEdit={(task) => setOpenTaskId(task.id)}
            onOpenDetail={(id) => setOpenTaskId(id)}
            statusLabels={statusLabels}
            priorityLabels={priorityLabels}
            customFieldDefs={[]}
            users={users}
            categoryColumnLabel={tc("quarter")}
            sortBy={sort}
            onSortChange={setSort}
            look="bordio"
          />
        )
      )}

      {/* The team's boards over its people (owner/Nazrin, 2026-12-10): people put here work on them. */}
      {view === "members" && canManage && <TeamBoardsStrip key={team.id} team={team} teams={teams} boards={topBoards} onChanged={loadTeams} />}
      {view === "members" && (
        <TeamMembersEditor
          team={team}
          teams={teams}
          people={people}
          canManage={canManage}
          onChanged={async () => { await loadTeams(); void loadTasks(true) }}
        />
      )}

      {view === "types" && canManage && (
        <TeamTaskTypesEditor key={team.id} team={team} teams={teams} onChanged={loadTeams} />
      )}

      {openTaskId && (
        <TaskPanel
          taskId={openTaskId}
          canEdit
          onClose={() => { setOpenTaskId(null); refreshTask(openTaskId).catch(() => {}) }}
          onMutated={() => { refreshTask(openTaskId).catch(() => {}) }}
          onOpenTask={(id) => { refreshTask(id).catch(() => {}); setOpenTaskId(id) }}
        />
      )}
    </div>
  )
}
