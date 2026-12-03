"use client"

import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Folder, Loader2, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useTaskTypes } from "@/components/tasks/use-task-types"
import type { TeamDTO } from "@/lib/tasks/board-teams"
import { tickedInCatalogueOrder } from "@/lib/tasks/team-task-types"
import { RemoveTaskTypesDialog } from "@/components/boards/remove-task-types-dialog"

interface BoardRow { id: string; name: string; parentDivisionId: string | null; boardTeamId?: string | null }

/**
 * A team's «Типы задач» tab, the admin's (Zeytun, 2026-12-02: Nazrin looked for where to add a
 * «Type» — in Bordio a team kept its own; owner: «Да, по командам», mock — «Давай»).
 *
 * Two things, saved together by one button: the team's boards (top-level; their sections follow)
 * and the types it ticks in the company's one catalogue. A task on those boards then offers only
 * the ticked types (lib/tasks/team-task-types.ts). «Добавить тип» puts a new type in the catalogue
 * at once and ticks it here; «Отметить типы, которые уже стоят в задачах команды» ticks the types
 * the tasks of the chosen boards already carry; «Убрать типы из списка…» takes a type no task has out
 * of the company's list (Nazrin, 2026-12-03: «как мне их отсюда удалить?» — RemoveTaskTypesDialog).
 */
export function TeamTaskTypesEditor({ team, teams, onChanged }: {
  team: TeamDTO
  /** Every team — a board taken from another team says from which. */
  teams: readonly TeamDTO[]
  onChanged: () => Promise<void> | void
}) {
  const t = useTranslations("boardTeams")
  const { types, refetch } = useTaskTypes(true)
  const [allBoards, setAllBoards] = useState<BoardRow[]>([])
  const [boards, setBoards] = useState<{ id: string; name: string }[]>(() => team.boards ?? [])
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(team.taskTypes ?? []))
  const [dirty, setDirty] = useState(false)
  const [status, setStatus] = useState<{ kind: "saved" | "error" | "note"; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [newType, setNewType] = useState("")
  const [removing, setRemoving] = useState(false)

  useEffect(() => {
    let alive = true
    fetch("/api/v1/divisions", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive) setAllBoards(((j?.data?.divisions ?? []) as BoardRow[])) })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  const sectionsOf = useMemo(() => {
    const count = new Map<string, number>()
    for (const board of allBoards) if (board.parentDivisionId) count.set(board.parentDivisionId, (count.get(board.parentDivisionId) ?? 0) + 1)
    return count
  }, [allBoards])
  const teamName = useMemo(() => new Map(teams.map((x) => [x.id, x.name])), [teams])
  const chosen = new Set(boards.map((b) => b.id))
  const addable = allBoards.filter((board) => board.parentDivisionId === null && !chosen.has(board.id))
  const tickedCount = types.filter((type) => ticked.has(type.name)).length

  const changed = () => { setDirty(true); setStatus(null) }
  const toggle = (name: string) => {
    setTicked((prev) => { const next = new Set(prev); if (next.has(name)) next.delete(name); else next.add(name); return next })
    changed()
  }

  const tickUsed = async () => {
    setBusy(true)
    const res = await fetch(`/api/v1/tasks/teams/${encodeURIComponent(team.id)}/used-types?boards=${encodeURIComponent(boards.map((b) => b.id).join(","))}`, { credentials: "include" }).catch(() => null)
    setBusy(false)
    const json = res?.ok ? await res.json().catch(() => null) : null
    if (!json) { setStatus({ kind: "error", text: t("saveFailed") }); return }
    const used = new Set<string>(json.data?.types ?? [])
    const add = types.filter((type) => used.has(type.name) && !ticked.has(type.name)).map((type) => type.name)
    if (used.size === 0) { setStatus({ kind: "note", text: t("typesTickUsedNone") }); return }
    setTicked((prev) => new Set([...prev, ...add]))
    if (add.length > 0) setDirty(true)
    setStatus({ kind: "note", text: t("typesTickUsedDone", { count: add.length }) })
  }

  const addType = async () => {
    const displayName = newType.trim()
    if (!displayName) return
    setBusy(true)
    setStatus(null)
    const res = await fetch("/api/v1/task-types", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ displayName }),
    }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    let name: string | null = res?.ok ? (json?.data?.name ?? null) : null
    let exists = false
    if (!name && res?.status === 400) {
      // The catalogue has it already (the name is one per company): tick that one.
      const same = types.find((type) => type.displayName.trim().toLocaleLowerCase() === displayName.toLocaleLowerCase())
      if (same) { name = same.name; exists = true }
    }
    setBusy(false)
    if (!name) { setStatus({ kind: "error", text: t("typesAddFailed") }); return }
    await refetch()
    setTicked((prev) => new Set([...prev, name as string]))
    setNewType("")
    setDirty(true)
    if (exists) setStatus({ kind: "note", text: t("typesAddExists") })
  }

  // A type gone from the company's list is gone from the ticks; the rest of the screen stays as it was,
  // unsaved changes included (the removal saved itself).
  const removed = async ({ removed: gone, failed }: { removed: { name: string; displayName: string }[]; failed: { displayName: string }[] }) => {
    if (gone.length > 0) {
      await refetch()
      setTicked((prev) => { const next = new Set(prev); for (const type of gone) next.delete(type.name); return next })
    }
    const names = (list: { displayName: string }[]) => list.map((type) => `«${type.displayName}»`).join(", ")
    if (failed.length > 0) setStatus({ kind: "error", text: t("typesRemoveFailed", { names: names(failed) }) })
    // The ticks not yet saved stay unsaved: say so, or the note would hide «There are unsaved changes».
    else if (gone.length > 0) setStatus({ kind: "note", text: [t("typesRemoveDone", { names: names(gone) }), dirty ? t("typesUnsaved") : ""].filter(Boolean).join(" ") })
  }

  const save = async () => {
    setBusy(true)
    setStatus(null)
    const res = await fetch(`/api/v1/tasks/teams/${encodeURIComponent(team.id)}`, {
      method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskTypes: tickedInCatalogueOrder(types, ticked), boardIds: boards.map((b) => b.id) }),
    }).catch(() => null)
    setBusy(false)
    if (!res?.ok) { setStatus({ kind: "error", text: t("saveFailed") }); return }
    setDirty(false)
    setStatus({ kind: "saved", text: t("typesSaved") })
    await onChanged()
  }

  return (
    <div className="space-y-3" data-testid="team-task-types">
      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">{t("typesBoardsTitle")}</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{t("typesBoardsHint")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {boards.map((board) => (
            <span key={board.id} data-testid="team-board-chip" className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-sm">
              <Folder className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              {board.name}
              {(sectionsOf.get(board.id) ?? 0) > 0 && <span className="text-muted-foreground">· {t("typesBoardSections", { count: sectionsOf.get(board.id) ?? 0 })}</span>}
              <button
                type="button"
                aria-label={t("typesRemoveBoard", { board: board.name })}
                onClick={() => { setBoards((prev) => prev.filter((b) => b.id !== board.id)); changed() }}
                className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
          <select
            value=""
            aria-label={t("typesAddBoard")}
            data-testid="team-board-add"
            disabled={addable.length === 0}
            onChange={(e) => {
              const board = addable.find((b) => b.id === e.target.value)
              if (!board) return
              setBoards((prev) => [...prev, { id: board.id, name: board.name }])
              changed()
            }}
            className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          >
            <option value="">{t("typesAddBoard")}</option>
            {addable.map((board) => {
              const other = board.boardTeamId && board.boardTeamId !== team.id ? teamName.get(board.boardTeamId) : null
              return <option key={board.id} value={board.id}>{other ? `${board.name} — ${t("typesBoardOtherTeam", { team: other })}` : board.name}</option>
            })}
          </select>
        </div>
        {boards.length === 0 && <p className="mt-2 text-sm text-muted-foreground" data-testid="team-no-boards">{t("typesNoBoards")}</p>}
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">{t("typesTitle")}</h2>
          <span className="text-sm text-muted-foreground" data-testid="team-types-count">{t("typesTicked", { ticked: tickedCount, total: types.length })}</span>
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">{t("typesHint")}</p>
        {tickedCount === 0 && <p className="mt-2 text-sm text-muted-foreground" data-testid="team-types-none">{t("typesNoneTicked")}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy || boards.length === 0} onClick={() => void tickUsed()} data-testid="team-types-tick-used">
            {t("typesTickUsed")}
          </Button>
          {boards.length === 0 && <span className="text-xs text-muted-foreground">{t("typesTickUsedNeedsBoard")}</span>}
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setRemoving(true)} data-testid="team-types-remove" className="sm:ml-auto">
            {t("typesRemoveOpen")}
          </Button>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {types.map((type) => (
            <label key={type.name} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={ticked.has(type.name)} onChange={() => toggle(type.name)} data-testid={`team-type-${type.name}`} />
              <span className={ticked.has(type.name) ? "" : "text-muted-foreground"}>{type.displayName}</span>
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
          <input
            value={newType}
            maxLength={60}
            onChange={(e) => setNewType(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addType() } }}
            placeholder={t("typesNewPlaceholder")}
            aria-label={t("typesNewPlaceholder")}
            data-testid="team-type-new"
            className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 text-sm"
          />
          <Button type="button" size="sm" variant="outline" disabled={busy || !newType.trim()} onClick={() => void addType()} data-testid="team-type-add">
            <Plus className="h-4 w-4" aria-hidden="true" /> {t("typesAdd")}
          </Button>
        </div>
      </section>

      {removing && <RemoveTaskTypesDialog open onOpenChange={setRemoving} types={types} onRemoved={removed} />}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={busy || !dirty} onClick={() => void save()} data-testid="team-types-save">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {t("save")}
        </Button>
        {dirty && !status && <span className="text-sm text-muted-foreground">{t("typesUnsaved")}</span>}
        {status && (
          <span role={status.kind === "error" ? "alert" : "status"} data-testid="team-types-status" className={status.kind === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
            {status.text}
          </span>
        )}
      </div>
    </div>
  )
}
