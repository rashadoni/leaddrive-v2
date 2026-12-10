"use client"

/**
 * «Komandanın lövhələri» on «Komandalar və istifadəçilər» — the boards a team opens to its people
 * (lib/tasks/team-boards.ts, owner 2026-12-10: «клиент через команды добавил… нужно так сделать»).
 * Chosen right where people are put into teams, so the two read together: who is in the team, and
 * which boards that gives them. A team without boards says so — its people see none.
 *
 * The same link as the team page's «Tapşırıq növləri» tab (PATCH /api/v1/tasks/teams/[id]
 * `boardIds`): a top-level board, one team at a time — taking a board from another team says whose
 * it is now. Saved at once, as everything else on this page.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, Loader2, X } from "lucide-react"
import { cn } from "@/lib/utils"
import type { TeamDTO } from "@/lib/tasks/board-teams"

export interface TopBoard {
  id: string
  name: string
  /** The team that owns it now, if any. */
  boardTeamId: string | null
  sections: number
}

/** The live top-level boards of GET /api/v1/divisions, each with its count of sections. */
export function topBoardsOf(data: unknown): TopBoard[] {
  const divisions = (Array.isArray((data as { divisions?: unknown } | null)?.divisions) ? (data as { divisions: unknown[] }).divisions : []) as Array<{ id: string; name: string; parentDivisionId: string | null; boardTeamId?: string | null }>
  return divisions.filter((d) => !d.parentDivisionId).map((d) => ({
    id: d.id,
    name: d.name,
    boardTeamId: d.boardTeamId ?? null,
    sections: divisions.filter((child) => child.parentDivisionId === d.id).length,
  }))
}

export function TeamBoardsStrip({ team, teams, boards, onChanged }: {
  team: TeamDTO
  teams: TeamDTO[]
  /** The organization's live top-level boards (folders and boards without a folder). */
  boards: TopBoard[]
  onChanged: () => Promise<void>
}) {
  const t = useTranslations("boardTeams")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const mine = team.boards ?? []
  const sectionsOf = new Map(boards.map((board) => [board.id, board.sections]))
  const teamName = new Map(teams.map((other) => [other.id, other.name]))
  const addable = boards.filter((board) => !mine.some((own) => own.id === board.id))
  const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"

  const save = async (boardIds: string[]) => {
    setBusy(true)
    setFailed(false)
    const res = await fetch(`/api/v1/tasks/teams/${team.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ boardIds }),
    }).catch(() => null)
    if (!res?.ok) setFailed(true)
    else await onChanged()
    setBusy(false)
  }

  return (
    <div className="mb-4 rounded-xl border border-border/60 bg-card px-4 py-3" data-testid="team-boards-strip">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-1 text-sm font-semibold">{t("typesBoardsTitle")}</h3>
        {mine.map((board) => (
          <span key={board.id} data-testid="team-boards-chip" data-board={board.id} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-muted pl-3 pr-1 text-sm">
            <span className="max-w-[16rem] truncate" title={board.name}>{board.name}</span>
            {(sectionsOf.get(board.id) ?? 0) > 0 && <span className="text-xs text-muted-foreground">· {t("typesBoardSections", { count: sectionsOf.get(board.id) ?? 0 })}</span>}
            <button
              type="button"
              data-testid="team-boards-remove"
              disabled={busy}
              title={t("typesRemoveBoard", { board: board.name })}
              aria-label={t("typesRemoveBoard", { board: board.name })}
              onClick={() => void save(mine.filter((own) => own.id !== board.id).map((own) => own.id))}
              className={cn("flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground", ring)}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
        ))}
        {addable.length > 0 && (
          <span className="relative">
            <select
              data-testid="team-boards-add"
              aria-label={`${t("typesAddBoard")} ${team.name}`}
              value=""
              disabled={busy}
              onChange={(e) => { if (e.target.value) void save([...mine.map((own) => own.id), e.target.value]) }}
              className={cn("h-8 max-w-[18rem] cursor-pointer appearance-none truncate rounded-lg border border-input bg-background pl-3 pr-8 text-sm text-muted-foreground disabled:cursor-default", ring)}
            >
              <option value="">{t("typesAddBoard")}</option>
              {addable.map((board) => {
                const other = board.boardTeamId && board.boardTeamId !== team.id ? teamName.get(board.boardTeamId) : null
                return <option key={board.id} value={board.id}>{other ? `${board.name} — ${t("typesBoardOtherTeam", { team: other })}` : board.name}</option>
              })}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          </span>
        )}
        {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />}
      </div>
      {mine.length === 0 ? (
        <p className="mt-2 text-sm text-amber-700 dark:text-amber-400" data-testid="team-boards-none">{t("teamBoardsNone")}</p>
      ) : (
        <p className="mt-2 text-xs leading-5 text-muted-foreground">{t("teamBoardsHint")}</p>
      )}
      {failed && <p role="alert" className="mt-2 text-sm text-destructive">{t("saveFailed")}</p>}
    </div>
  )
}
