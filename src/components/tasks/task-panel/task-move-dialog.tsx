"use client"

import { useMemo } from "react"
import { useTranslations } from "next-intl"
import { Check } from "lucide-react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export interface BoardChoice { id: string; label: string; name: string; group: string }

/**
 * «Başqa lövhəyə köçür» — Bordio's «Move to» on the task card's ⋮ menu
 * (Ulviyyə, Zeytun, 2026-12-01: «səhvən taski Noyabra yazdım, bütövlüklə move
 * to December etmək istəyirəm»). Every board the person sees, by folder, in the
 * folders' own order; a click moves the task there, with all it has. The same
 * move as the card's «Lövhə» field.
 */
export function TaskMoveDialog({ open, onOpenChange, boards, currentId, onPick }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  boards: readonly BoardChoice[]
  currentId: string
  onPick: (boardId: string) => void
}) {
  const t = useTranslations("taskPanel")
  const groups = useMemo(() => {
    const byGroup = new Map<string, BoardChoice[]>()
    for (const board of boards) byGroup.set(board.group, [...(byGroup.get(board.group) ?? []), board])
    return [...byGroup.entries()]
  }, [boards])
  return (
    <Dialog open={open} onOpenChange={onOpenChange} widthClassName="max-w-3xl">
      <DialogHeader>
        <DialogTitle>{t("moveToBoard")}</DialogTitle>
      </DialogHeader>
      <DialogContent>
        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]" data-testid="task-move-boards">
          {groups.map(([group, list]) => (
            <section key={group || "-"} className="min-w-0">
              {group && <h3 className="mb-1 truncate px-2 text-xs font-medium text-muted-foreground">{group}</h3>}
              <ul>
                {list.map((board) => {
                  const here = board.id === currentId
                  return (
                    <li key={board.id}>
                      <button
                        type="button"
                        disabled={here}
                        onClick={() => onPick(board.id)}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:cursor-default disabled:text-muted-foreground disabled:hover:bg-transparent"
                      >
                        <span className="min-w-0 flex-1 truncate">{board.name}</span>
                        {here && <span className="inline-flex shrink-0 items-center gap-1 text-xs"><Check className="h-3.5 w-3.5" aria-hidden="true" /> {t("currentBoard")}</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
