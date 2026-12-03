"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { TaskTypeDTO } from "@/components/tasks/use-task-types"

interface TypeUsage { name: string; tasks: number; boards: string[]; teams: string[] }

/**
 * «Növləri siyahıdan sil» on a team's «Tapşırıq növləri» tab (Zeytun, 2026-12-03: Nazrin wanted
 * Feature, Bug, Epic, Task and Story off the list and found no way to — the company's list was
 * managed only behind a board's gear).
 *
 * The list is one for the company, so a removed type goes for every team. Only a type no task has
 * can go (the server refuses the rest); a type on tasks stays and says how many and on which
 * boards — the team unticks it instead. At Zeytun «Task» was on 296 tasks of two other teams'
 * boards: a new task gets it by default.
 */
export function RemoveTaskTypesDialog({ open, onOpenChange, types, onRemoved }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The types the tab shows, in its order (the company's active ones). */
  types: readonly TaskTypeDTO[]
  /** After a removal: the names gone and the ones the server kept. */
  onRemoved: (result: { removed: TaskTypeDTO[]; failed: TaskTypeDTO[] }) => Promise<void> | void
}) {
  const t = useTranslations("boardTeams")
  const [usage, setUsage] = useState<Map<string, TypeUsage> | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  // Mounted afresh on every opening (the tab renders it only while open): the count is read now.
  useEffect(() => {
    let alive = true
    fetch("/api/v1/task-types/usage", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!alive) return
        if (!Array.isArray(json?.data)) { setLoadFailed(true); return }
        setUsage(new Map((json.data as TypeUsage[]).map((row) => [row.name, row])))
      })
      .catch(() => { if (alive) setLoadFailed(true) })
    return () => { alive = false }
  }, [])

  // A type the count does not know (added a moment ago, or the fallback list of a company without its
  // own rows) is not offered for removal: only a counted, real row is.
  const free = usage ? types.filter((type) => usage.get(type.name)?.tasks === 0 && !type.id.startsWith("default-")) : []
  const used = usage ? types.filter((type) => (usage.get(type.name)?.tasks ?? 0) > 0) : []

  const toggle = (name: string) => setPicked((prev) => {
    const next = new Set(prev)
    if (next.has(name)) next.delete(name); else next.add(name)
    return next
  })

  const remove = async () => {
    const chosen = free.filter((type) => picked.has(type.name))
    if (chosen.length === 0) return
    setBusy(true)
    const removed: TaskTypeDTO[] = []
    const failed: TaskTypeDTO[] = []
    for (const type of chosen) {
      const res = await fetch(`/api/v1/task-types/${encodeURIComponent(type.id)}`, { method: "DELETE", credentials: "include" }).catch(() => null)
      if (res?.ok) removed.push(type); else failed.push(type)
    }
    await onRemoved({ removed, failed })
    setBusy(false)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }} widthClassName="max-w-3xl" maxHeightClassName="max-h-[92vh]">
      <DialogHeader>
        <DialogTitle>{t("typesRemoveTitle")}</DialogTitle>
        <DialogDescription>{t("typesRemoveHint")}</DialogDescription>
      </DialogHeader>
      <DialogContent className="space-y-5">
        {!usage && !loadFailed && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="remove-types-loading">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("typesRemoveLoading")}
          </p>
        )}
        {loadFailed && <p role="alert" className="text-sm text-destructive">{t("typesRemoveLoadFailed")}</p>}
        {usage && (
          <>
            <section data-testid="remove-types-free">
              <h3 className="text-sm font-semibold">{t("typesRemoveFreeTitle")}</h3>
              {free.length === 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">{t("typesRemoveFreeNone")}</p>
              ) : (
                <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                  {free.map((type) => {
                    const teams = usage.get(type.name)?.teams ?? []
                    return (
                      <label key={type.name} className="flex items-start gap-2 text-sm">
                        <input type="checkbox" className="mt-0.5" checked={picked.has(type.name)} onChange={() => toggle(type.name)} data-testid={`remove-type-${type.name}`} />
                        <span className="min-w-0">
                          <span className="block">{type.displayName}</span>
                          {teams.length > 0 && <span className="block text-xs text-muted-foreground">{t("typesRemoveTickedBy", { teams: teams.join(", ") })}</span>}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
            </section>
            {used.length > 0 && (
              <section data-testid="remove-types-used">
                <h3 className="text-sm font-semibold">{t("typesRemoveUsedTitle")}</h3>
                <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                  {used.map((type) => {
                    const row = usage.get(type.name)
                    return (
                      <li key={type.name} className="flex items-start gap-2 text-sm" data-testid={`kept-type-${type.name}`}>
                        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block">
                            {type.displayName} <span className="text-muted-foreground">· {t("typesRemoveTasks", { count: row?.tasks ?? 0 })}</span>
                          </span>
                          {(row?.boards.length ?? 0) > 0 && <span className="block text-xs text-muted-foreground">{row!.boards.join(", ")}</span>}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}
          </>
        )}
      </DialogContent>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
        <Button type="button" variant="destructive" disabled={busy || picked.size === 0} onClick={() => void remove()} data-testid="remove-types-confirm">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {t("typesRemoveConfirm", { count: picked.size })}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
