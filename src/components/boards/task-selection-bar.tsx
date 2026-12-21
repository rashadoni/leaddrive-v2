"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { FolderInput, X } from "lucide-react"
import { TaskMoveDialog, type BoardChoice } from "@/components/tasks/task-panel/task-move-dialog"

/**
 * What can be done with the tasks ticked in a board's list.
 *
 * Nazrin, Zeytun, 2026-12-01: «bu 4 task dekabra aiddir… Bordioda move edirdin
 * hansı lövhəyə istəyirsənsə» — the rows were ticked on «11. NOYABR 26 MX» and
 * nothing could be done with them. One move per task through the task's own
 * PATCH, so each keeps the rules of the card's «Lövhə» field (who may move it,
 * its key, messages, subtasks and files go with it); a task the person may not
 * move is counted, not hidden.
 */
export function TaskSelectionBar({ selectedIds, currentBoardId, onMoved, onClear }: {
  selectedIds: ReadonlySet<string>
  /** The board being looked at; in a folder's list the tasks come from several. */
  currentBoardId?: string
  onMoved: () => void
  onClear: () => void
}) {
  const t = useTranslations("taskPanel")
  const [open, setOpen] = useState(false)
  const [boards, setBoards] = useState<BoardChoice[] | null>(null)
  const [moving, setMoving] = useState(false)
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null)
  const count = selectedIds.size

  const openPicker = async () => {
    setNote(null)
    if (!boards) {
      const json = await fetch("/api/v1/divisions", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      const list = (json?.data?.divisions ?? []) as { id: string; name: string; isDepartment?: boolean; parentDivisionId?: string | null }[]
      setBoards(list.filter((d) => !d.isDepartment).map((d) => {
        const group = list.find((p) => p.id === d.parentDivisionId)?.name ?? ""
        return { id: d.id, name: d.name, group, label: [group, d.name].filter(Boolean).join(" · ") }
      }))
    }
    setOpen(true)
  }

  const moveTo = async (boardId: string) => {
    setOpen(false)
    setMoving(true)
    let moved = 0
    let failed = 0
    for (const id of selectedIds) {
      const res = await fetch(`/api/v1/tasks/${encodeURIComponent(id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ divisionId: boardId }),
      }).catch(() => null)
      if (res?.ok) moved += 1
      else failed += 1
    }
    setMoving(false)
    const board = boards?.find((b) => b.id === boardId)?.name ?? ""
    setNote(failed
      ? { text: `${moved ? `${t("movedTo", { count: moved, board })} ` : ""}${t("moveFailed", { count: failed })}`, failed: true }
      : { text: t("movedTo", { count: moved, board }), failed: false })
    onMoved()
  }

  if (!count && !note) return null
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 text-sm" data-testid="task-selection-bar">
      {count > 0 && (
        <>
          <span className="font-medium" data-testid="task-selection-count">{t("selectedCount", { count })}</span>
          <button
            type="button"
            data-testid="task-selection-move"
            disabled={moving}
            onClick={() => void openPicker()}
            className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 hover:bg-muted disabled:opacity-60"
          >
            <FolderInput className="h-4 w-4" aria-hidden="true" /> {t("moveToBoard")}
          </button>
          <button type="button" onClick={onClear} disabled={moving} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-muted-foreground hover:bg-muted">
            <X className="h-4 w-4" aria-hidden="true" /> {t("clearSelection")}
          </button>
        </>
      )}
      {note && (
        <span role="status" data-testid="task-selection-note" className={note.failed ? "text-destructive" : "text-muted-foreground"}>{note.text}</span>
      )}
      {boards && (
        <TaskMoveDialog open={open} onOpenChange={setOpen} boards={boards} currentId={currentBoardId ?? ""} onPick={(id) => void moveTo(id)} />
      )}
    </div>
  )
}
