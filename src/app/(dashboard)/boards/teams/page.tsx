"use client"

/**
 * «Komandalar və istifadəçilər» — Bordio's «Teams & Users» (owner, 2026-11-13:
 * «нужно добавить раздел teams and users с тем же функционалом»; mockup →
 * «Да, делай»). Teams on the left; on the right the organization's people with
 * their team, their role in it, whether they see the boards' reports, and
 * whether they are active.
 *
 * The people are the organization's users — the same rows «Ayarlar →
 * İstifadəçilər» shows (owner: «пользователь, который создаётся в разделе
 * команда, чтоб был виден и в разделе пользователи») — a person added here is
 * made through the same API and is there at once. A row opens the same user
 * card and the same password reset as that page (owner, 2026-12-03: «тут нет
 * функции редактировать пользователя … сбросить пароль»; mock — «Давай»):
 * components/settings/user-card-dialogs. Two-step sign-in and deleting a
 * person stay there. The section is the admin's alone.
 * Only the people the boards are open to are listed (lib/tasks/board-teams-roster);
 * the rest are counted under the table, with where their access is given.
 * A team opens its boards to its people (lib/tasks/team-boards.ts, 2026-12-10): a picked team
 * shows and chooses its boards above its people (components/boards/team-boards-strip).
 *
 * The look (owner, 2026-11-13, on the first cut: «как будто 2008-й год»): the
 * team list is a plain list of equal rows, not `data-crm-filter` pills — that
 * attribute makes the workspace stylesheet draw a bordered chip of the text's
 * own width. Lines are quiet, a choice in a cell reads as text until touched.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, Info, KeyRound, Loader2, Lock, Pencil, Plus, Trash2, UserPlus, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { NewTeamUserDialog } from "@/components/boards/new-team-user-dialog"
import { TeamBoardsStrip, type TopBoard } from "@/components/boards/team-boards-strip"
import { ResetPasswordDialog, UserFormDialog, type RoleConfig, type User } from "@/components/settings/user-card-dialogs"
import type { TeamDTO, TeamRole } from "@/lib/tasks/board-teams"
import { boardTeamsRoster } from "@/lib/tasks/board-teams-roster"

/** A row of GET /api/v1/users — the whole user, so the row can open the user card on it. */
type Person = User

const initials = (name: string) => name.split(/\s+/u).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("")

export default function TeamsAndUsersPage() {
  const t = useTranslations("boardTeams")
  const tu = useTranslations("settingsUsers")
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId ? String(session.user.organizationId) : undefined
  const [teams, setTeams] = useState<TeamDTO[] | null>(null)
  const [canManage, setCanManage] = useState(false)
  const [people, setPeople] = useState<Person[]>([])
  const [selected, setSelected] = useState<string>("") // "" = everyone
  // What went wrong, by kind — the words are picked when drawn, so reading the
  // page never depends on the translator's identity.
  const [error, setError] = useState<"load" | "save" | "name" | null>(null)
  const [newTeam, setNewTeam] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  // The person whose user card or password reset is open (the same windows as «Ayarlar → İstifadəçilər»).
  const [editing, setEditing] = useState<Person | null>(null)
  const [resetting, setResetting] = useState<Person | null>(null)
  const [roles, setRoles] = useState<RoleConfig[]>([])
  // Who follows every task on the boards (lib/tasks/task-watcher.ts): "" = nobody.
  const [watcher, setWatcher] = useState("")
  // The live top-level boards a team may own (the admin reads every board).
  const [topBoards, setTopBoards] = useState<TopBoard[]>([])

  const load = useCallback(async () => {
    const [teamsRes, usersRes, reporterRes, rolesRes, boardsRes] = await Promise.all([
      fetch("/api/v1/tasks/teams", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/v1/users", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/v1/tasks/watcher", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/v1/settings/roles", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/v1/divisions", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
    const divisions = (Array.isArray(boardsRes?.data?.divisions) ? boardsRes.data.divisions : []) as Array<{ id: string; name: string; parentDivisionId: string | null; boardTeamId?: string | null }>
    setTopBoards(divisions.filter((d) => !d.parentDivisionId).map((d) => ({
      id: d.id, name: d.name, boardTeamId: d.boardTeamId ?? null,
      sections: divisions.filter((child) => child.parentDivisionId === d.id).length,
    })))
    if (Array.isArray(rolesRes?.data?.roles)) setRoles(rolesRes.data.roles)
    setWatcher(reporterRes?.data?.watcher?.id ?? "")
    if (!teamsRes) { setError("load"); setTeams([]); return }
    setTeams(teamsRes.data.teams)
    setCanManage(teamsRes.data.canManage === true)
    setPeople(Array.isArray(usersRes?.data) ? usersRes.data : [])
  }, [])
  useEffect(() => { void load() }, [load])

  // Who is where: read off the teams, so one answer decides every column. A person may be in several
  // teams, with a role in each (Zeytun, 2026-12-02: Sabina in Digital and Traditional).
  const membership = useMemo(() => {
    const map = new Map<string, { teamId: string; name: string; role: TeamRole }[]>()
    for (const team of teams ?? []) for (const member of team.members) {
      map.set(member.userId, [...(map.get(member.userId) ?? []), { teamId: team.id, name: team.name, role: member.role }])
    }
    return map
  }, [teams])
  // The people the boards are open to, and anyone already placed here (a team, the watcher) whatever their card says.
  const roster = boardTeamsRoster(people, new Set([...membership.keys(), ...(watcher ? [watcher] : [])]))
  const active = roster.people
  const shown = selected ? active.filter((p) => membership.get(p.id)?.some((m) => m.teamId === selected)) : active
  // Who can still go into the picked team: the people the boards are open to, not in it yet.
  const addable = selected ? active.filter((p) => !membership.get(p.id)?.some((m) => m.teamId === selected)) : []

  const send = async (url: string, method: string, body?: unknown): Promise<boolean> => {
    setError(null)
    const res = await fetch(url, {
      method, credentials: "include",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }).catch(() => null)
    if (!res?.ok) {
      const json = await res?.json().catch(() => null)
      setError(json?.code === "TEAM_NAME_TAKEN" ? "name" : "save")
      return false
    }
    return true
  }
  const createTeam = async () => {
    const name = (newTeam ?? "").trim()
    if (!name) { setNewTeam(null); return }
    if (await send("/api/v1/tasks/teams", "POST", { name })) { setNewTeam(null); await load() }
  }
  const renameTeam = async () => {
    if (!renaming) return
    const name = renaming.name.trim()
    if (name && await send(`/api/v1/tasks/teams/${renaming.id}`, "PATCH", { name })) await load()
    setRenaming(null)
  }
  const removeTeam = async (id: string) => {
    if (await send(`/api/v1/tasks/teams/${id}`, "DELETE")) { if (selected === id) setSelected(""); await load() }
    setRemoving(null)
  }
  const joinTeam = async (userId: string, teamId: string) => {
    if (teamId && await send("/api/v1/tasks/teams/members", "PUT", { userId, teamId })) await load()
  }
  const leaveTeam = async (userId: string, teamId: string) => {
    if (await send("/api/v1/tasks/teams/members", "PUT", { userId, teamId: null, fromTeamId: teamId })) await load()
  }
  const setRole = async (userId: string, teamId: string, role: TeamRole) => {
    if (await send("/api/v1/tasks/teams/members", "PUT", { userId, teamId, role })) await load()
  }
  const saveWatcher = async (id: string) => {
    setWatcher(id)
    if (!(await send("/api/v1/tasks/watcher", "PUT", { userId: id || null }))) await load()
  }
  const setReports = async (person: Person, open: boolean) => {
    setPeople((list) => list.map((p) => (p.id === person.id ? { ...p, boardReportsHidden: !open } : p)))
    if (!(await send(`/api/v1/users/${person.id}`, "PUT", { boardReportsHidden: !open }))) await load()
  }


  if (teams === null) {
    return <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("loading")}</p>
  }
  // The section is the admin's: nobody else manages people, and a colleague's e-mail is not theirs to browse.
  if (!canManage && error !== "load") {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center px-6 pt-24 text-center" data-testid="teams-admin-only">
        <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground"><Lock className="h-5 w-5" aria-hidden="true" /></span>
        <h1 className="text-lg font-semibold tracking-tight">{t("title")}</h1>
        <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{t("adminOnlyPage")}</p>
      </div>
    )
  }
  const selectedTeam = teams.find((team) => team.id === selected) ?? null
  const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
  // One row shape for «everyone» and for each team: the same width, the name whole, the head-count on the right.
  const teamRow = (on: boolean) => cn(
    "group/team relative flex h-10 items-center rounded-lg text-sm transition-colors duration-150",
    on ? "bg-muted text-foreground" : "text-foreground/75 hover:bg-muted/60 hover:text-foreground",
  )
  const teamButton = cn("flex h-full min-w-0 flex-1 items-center gap-3 rounded-lg px-3 text-left", ring)
  const count = "shrink-0 text-xs tabular-nums text-muted-foreground"
  // A cell's choice reads as text until the row is touched: no boxes down the column, the arrow in one line.
  const choice = cn(
    "peer h-8 w-full cursor-pointer appearance-none truncate rounded-md border border-transparent bg-transparent pl-2.5 pr-8 text-sm transition-colors duration-150",
    "hover:border-input hover:bg-background focus-visible:border-input focus-visible:bg-background disabled:cursor-default disabled:hover:border-transparent disabled:hover:bg-transparent",
    ring,
  )
  const arrow = "pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/60 transition-colors peer-hover:text-foreground peer-focus-visible:text-foreground"
  const line = "border-border/60"
  const rowAction = "inline-flex h-7 items-center gap-1.5 rounded-md border border-input bg-background px-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-muted"

  return (
    <div className="mx-auto max-w-6xl pb-16">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-7">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <button type="button" data-crm-button="default" data-testid="teams-add-user" onClick={() => setAdding(true)} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
          <UserPlus className="h-4 w-4" aria-hidden="true" /> {t("addUser")}
        </button>
      </header>
      {error && <p role="alert" className="mb-5 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">{t(error === "load" ? "loadFailed" : error === "name" ? "nameTaken" : "saveFailed")}</p>}

      <div className="grid items-start gap-x-10 gap-y-8 md:grid-cols-[17rem_minmax(0,1fr)]">
        <div className="md:sticky md:top-4">
        <nav aria-label={t("teams")} data-testid="teams-list">
          <h2 className="mb-2 px-3 text-sm font-semibold">{t("teams")}</h2>
          <div className={teamRow(selected === "")}>
            <button type="button" aria-current={selected === "" ? "true" : undefined} onClick={() => setSelected("")} className={teamButton}>
              <span className={cn("min-w-0 flex-1 truncate", selected === "" && "font-medium")}>{t("allTeams")}</span>
              <span className={count}>{active.length}</span>
            </button>
          </div>
          {teams.map((team) => {
            const on = selected === team.id
            return (
              <div key={team.id} className={cn(teamRow(on), "mt-0.5")} data-testid="teams-team" data-team={team.id}>
                {renaming?.id === team.id ? (
                  <input
                    autoFocus
                    aria-label={`${t("rename")}: ${team.name}`}
                    value={renaming.name}
                    onChange={(e) => setRenaming({ id: team.id, name: e.target.value })}
                    onBlur={() => void renameTeam()}
                    onKeyDown={(e) => { if (e.key === "Enter") void renameTeam(); if (e.key === "Escape") setRenaming(null) }}
                    className={cn("h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm", ring)}
                  />
                ) : removing === team.id ? (
                  <>
                    <span className="min-w-0 flex-1 truncate px-3" title={team.name}>{team.name}</span>
                    <span className="mr-1.5 flex shrink-0 items-center gap-1">
                      <button type="button" data-testid="teams-team-remove-yes" onClick={() => void removeTeam(team.id)} className={cn("h-7 rounded-md bg-destructive/10 px-2.5 text-xs font-medium text-destructive hover:bg-destructive/15", ring)}>{t("removeYes")}</button>
                      <button type="button" onClick={() => setRemoving(null)} className={cn("h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-background hover:text-foreground", ring)}>{t("no")}</button>
                    </span>
                  </>
                ) : (
                  <>
                    <button type="button" aria-current={on ? "true" : undefined} onClick={() => setSelected(team.id)} className={teamButton}>
                      <span className={cn("min-w-0 flex-1 truncate", on && "font-medium")} title={team.name}>{team.name}</span>
                      <span className={cn(count, "transition-opacity group-hover/team:opacity-0")}>{team.members.length}</span>
                    </button>
                    {/* The row's own actions take the head-count's place when the row is touched: the row never changes width. */}
                    <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/team:opacity-100">
                      <button type="button" title={t("rename")} aria-label={`${t("rename")}: ${team.name}`} onClick={() => setRenaming({ id: team.id, name: team.name })} className={cn("flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground", ring)}><Pencil className="h-3.5 w-3.5" /></button>
                      <button type="button" title={t("removeTeam")} aria-label={`${t("removeTeam")}: ${team.name}`} data-testid="teams-team-remove" onClick={() => setRemoving(team.id)} className={cn("flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-destructive", ring)}><Trash2 className="h-3.5 w-3.5" /></button>
                    </span>
                  </>
                )}
              </div>
            )
          })}
          {removing && <p className="mt-2 px-3 text-xs leading-5 text-muted-foreground">{t("removeTeamHint")}</p>}
          <div className={cn("mt-2 border-t pt-2", line)}>
            {newTeam === null ? (
              <button type="button" data-testid="teams-create" onClick={() => setNewTeam("")} className={cn("flex h-10 w-full items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground transition-colors duration-150 hover:bg-muted/60 hover:text-foreground", ring)}>
                <Plus className="h-4 w-4" aria-hidden="true" /> {t("createTeam")}
              </button>
            ) : (
              <input
                autoFocus
                data-testid="teams-create-name"
                aria-label={t("teamName")}
                value={newTeam}
                placeholder={t("teamName")}
                onChange={(e) => setNewTeam(e.target.value)}
                onBlur={() => void createTeam()}
                onKeyDown={(e) => { if (e.key === "Enter") void createTeam(); if (e.key === "Escape") setNewTeam(null) }}
                className={cn("h-10 w-full rounded-lg border border-input bg-background px-3 text-sm placeholder:text-muted-foreground", ring)}
              />
            )}
          </div>
        </nav>
        {/* Nazrin, Zeytun, 2026-11-27: «tag olunmasam belə hamısı mənə gələ bilməz? Default?» — she follows every task (task-watcher.ts). */}
        <section className={cn("mt-6 border-t pt-4", line)} data-testid="teams-task-watcher">
          <label htmlFor="teams-task-watcher-select" className="mb-1 block px-3 text-sm font-semibold">{t("taskWatcher")}</label>
          <p className="mb-2 px-3 text-xs leading-5 text-muted-foreground">{t("taskWatcherHint")}</p>
          <div className="relative">
            <select
              id="teams-task-watcher-select"
              value={watcher}
              onChange={(e) => void saveWatcher(e.target.value)}
              className={cn("h-10 w-full cursor-pointer appearance-none truncate rounded-lg border border-input bg-background pl-3 pr-9 text-sm", ring)}
            >
              <option value="">{t("taskWatcherNone")}</option>
              {active.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          </div>
        </section>
        </div>

        <section className="min-w-0" data-testid="teams-people" aria-labelledby="teams-people-title">
          <div className="mb-3 flex min-h-9 flex-wrap items-center gap-2 px-1">
            <h2 id="teams-people-title" className="truncate text-sm font-semibold">{selectedTeam?.name ?? t("allPeople")}</h2>
            <span className="text-sm tabular-nums text-muted-foreground">{shown.length}</span>
            {/* A team picked: an existing person goes into it right here (owner, 2026-12-02: «и как добавлять? тут опять
                создать» — the only button on this page makes a NEW person). Their other teams stay. */}
            {selectedTeam && (
              <span className="relative ml-auto">
                <select
                  data-testid="teams-add-existing"
                  aria-label={`${t("addToTeam")}: ${selectedTeam.name}`}
                  value=""
                  disabled={addable.length === 0}
                  onChange={(e) => void joinTeam(e.target.value, selectedTeam.id)}
                  className={cn("h-9 max-w-[18rem] cursor-pointer appearance-none truncate rounded-lg border border-input bg-background pl-3 pr-9 text-sm font-medium disabled:cursor-default disabled:text-muted-foreground", ring)}
                >
                  <option value="">{addable.length ? `+ ${t("addToTeam")}` : t("everyoneInTeam")}</option>
                  {addable.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              </span>
            )}
          </div>
          {selectedTeam && <TeamBoardsStrip key={selectedTeam.id} team={selectedTeam} teams={teams} boards={topBoards} onChanged={load} />}
          {/* Everyone shown: name the teams whose people see no board, as the page where it is fixed. */}
          {!selectedTeam && teams.some((team) => (team.boards ?? []).length === 0) && (
            <p className="mb-4 rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300" data-testid="teams-without-boards">
              {t("teamsWithoutBoards", { count: teams.filter((team) => (team.boards ?? []).length === 0).length, names: teams.filter((team) => (team.boards ?? []).length === 0).map((team) => `«${team.name}»`).join(", ") })}
            </p>
          )}
          <div className={cn("overflow-hidden rounded-xl border bg-card", line)}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[46rem] text-sm">
                <thead>
                  <tr className={cn("h-10 border-b text-left text-xs text-muted-foreground", line)}>
                    <th className="px-4 font-medium">{t("colName")}</th>
                    <th className="w-[17.5rem] px-4 font-medium">{t("colTeam")}</th>
                    <th className="w-[9rem] px-4 font-medium">{t("colTeamRole")}</th>
                    <th className="w-[9.5rem] px-4 font-medium">
                      <span className="inline-flex items-center gap-1.5" title={t("reportsHint")}>{t("colReports")} <Info className="h-3.5 w-3.5 opacity-70" aria-hidden="true" /></span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((person) => {
                    const mine = membership.get(person.id) ?? []
                    const joinable = teams.filter((team) => !mine.some((m) => m.teamId === team.id))
                    const admin = person.role === "admin" || person.role === "superadmin"
                    const reportsOpen = admin || !person.boardReportsHidden
                    return (
                      <tr key={person.id} className={cn("h-14 border-b transition-colors duration-150 last:border-0 hover:bg-muted/40", line)} data-testid="teams-person" data-user={person.id}>
                        <td className="px-4 py-2.5 align-top">
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-[11px] font-medium tracking-tight text-zinc-700 dark:bg-zinc-700 dark:text-zinc-100" aria-hidden="true">{initials(person.name)}</span>
                            <span className="min-w-0">
                              <span className="block truncate leading-5">{person.name}</span>
                              {person.email && <span className="block truncate text-xs leading-4 text-muted-foreground">{person.email}</span>}
                            </span>
                          </div>
                          {/* The person's own card and password — the same windows as «Ayarlar → İstifadəçilər», with words
                              on the buttons, next to whom they open (a column of their own pushed the table sideways). */}
                          <div className="mt-2 flex flex-wrap gap-1.5 pl-11">
                            <button type="button" data-testid="teams-person-edit" aria-label={tu("editUserNamed", { name: person.name })} onClick={() => setEditing(person)} className={cn(rowAction, ring)}>
                              <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {tu("editAction")}
                            </button>
                            <button type="button" data-testid="teams-person-password" aria-label={tu("passwordResetUserNamed", { name: person.name })} onClick={() => setResetting(person)} className={cn(rowAction, ring)}>
                              <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {tu("passwordResetAction")}
                            </button>
                          </div>
                        </td>
                        {/* One line per team the person is in: the team (× takes them out of it) and their role there. */}
                        <td className="px-4 py-2 align-top">
                          <div className="flex flex-col gap-1">
                            {mine.map((m) => (
                              <div key={m.teamId} data-testid="teams-person-membership" data-team={m.teamId} className="flex h-9 items-center gap-1.5">
                                <span className="min-w-0 flex-1 truncate text-sm">{m.name}</span>
                                <button
                                  type="button"
                                  data-testid="teams-person-leave"
                                  title={t("removeFromTeam")}
                                  aria-label={`${t("removeFromTeam")}: ${m.name} — ${person.name}`}
                                  onClick={() => void leaveTeam(person.id, m.teamId)}
                                  className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground", ring)}
                                >
                                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            ))}
                            {joinable.length > 0 && (
                              <span className="relative -ml-2.5 block">
                                <select data-testid="teams-person-add-team" aria-label={`${t("addToTeam")}: ${person.name}`} value="" onChange={(e) => void joinTeam(person.id, e.target.value)} className={cn(choice, "text-muted-foreground")}>
                                  <option value="">{mine.length ? t("addAnotherTeam") : t("noTeam")}</option>
                                  {joinable.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                                </select>
                                <ChevronDown className={arrow} aria-hidden="true" />
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2 align-top">
                          {mine.length ? (
                            <div className="flex flex-col gap-1">
                              {mine.map((m) => (
                                <span key={m.teamId} className="relative -ml-2.5 block h-9">
                                  <select data-testid="teams-person-role" data-team={m.teamId} aria-label={`${t("colTeamRole")}: ${person.name}, ${m.name}`} value={m.role} onChange={(e) => void setRole(person.id, m.teamId, e.target.value as TeamRole)} className={cn(choice, m.role === "leader" && "font-medium")}>
                                    <option value="member">{t("roleMember")}</option>
                                    <option value="leader">{t("roleLeader")}</option>
                                  </select>
                                  <ChevronDown className={arrow} aria-hidden="true" />
                                </span>
                              ))}
                            </div>
                          ) : <span className="flex h-9 items-center text-muted-foreground/70" aria-hidden="true">—</span>}
                        </td>
                        <td className="px-4">
                          {admin ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" title={t("reportsAlways")}><Check className="h-3.5 w-3.5" aria-hidden="true" /> {t("reportsAdmin")}</span>
                          ) : (
                            <button
                              type="button"
                              data-crm-color-role="toggle"
                              data-testid="teams-person-reports"
                              aria-pressed={reportsOpen}
                              aria-label={`${t("colReports")}: ${person.name}`}
                              title={t("reportsHint")}
                              onClick={() => void setReports(person, !reportsOpen)}
                              className={cn("relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200", ring, reportsOpen ? "bg-emerald-600" : "bg-muted-foreground/35")}
                            >
                              <span className={cn("pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out", reportsOpen && "translate-x-4")} />
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                  {shown.length === 0 && (
                    <tr><td colSpan={4} className="px-4 py-12 text-center text-sm text-muted-foreground">{t("nobody")}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className={cn("border-t bg-muted/30 px-4 py-3 text-xs leading-5 text-muted-foreground", line)}>
              {selected === "" && roster.withoutAccess > 0 && (
                <span className="block" data-testid="teams-without-access">{t("withoutAccess", { count: roster.withoutAccess })}</span>
              )}
              {t("fullCardHint")} <Link href="/settings/users" className={cn("rounded font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground", ring)}>{t("fullCardLink")}</Link>
            </p>
          </div>
        </section>
      </div>

      {editing && (
        <UserFormDialog
          open
          onOpenChange={(open) => { if (!open) setEditing(null) }}
          onSaved={() => { void load() }}
          editUser={editing}
          orgId={orgId}
          availableRoles={roles}
        />
      )}
      {resetting && (
        <ResetPasswordDialog
          open
          onOpenChange={(open) => { if (!open) setResetting(null) }}
          onSaved={() => { void load() }}
          user={resetting}
          orgId={orgId}
          currentUserId={session?.user?.id}
        />
      )}

      {adding && (
        <NewTeamUserDialog
          teams={teams}
          defaultTeam={selected}
          onClose={() => setAdding(false)}
          onAdded={async () => { setAdding(false); await load() }}
        />
      )}
    </div>
  )
}
