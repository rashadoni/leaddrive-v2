"use client"

/**
 * The buttons a board admin has on an open folder or board — «Создать копию»
 * and «В архив» — and the strip an archived one carries, with «Вернуть из
 * архива» (src/lib/tasks/board-archive.ts). The archived board itself works as
 * before: the strip only says where it went and how to bring it back.
 */

import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Archive, ArchiveRestore, Copy, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { BoardCopyDialog } from "@/components/boards/board-copy-dialog"
import { formatDate } from "@/lib/format-date"
import { announceBoardsChanged } from "@/lib/tasks/boards-changed"

export interface ArchiveBoardInfo {
  id: string
  name: string
  isDepartment?: boolean
  isActive?: boolean
  archivedAt?: string | null
  archivedBy?: { id: string; name: string } | null
  parentDivisionId?: string | null
}

/**
 * The board that went to the archive and comes back by «Вернуть»: the board
 * itself, or — for a section that went with its folder — the folder.
 */
export function archiveEntryOf<T extends ArchiveBoardInfo>(board: T | null | undefined, all: readonly T[]): T | null {
  if (!board || board.isActive !== false) return null
  const parent = board.parentDivisionId ? all.find((d) => d.id === board.parentDivisionId) : undefined
  return parent && parent.isActive === false ? parent : board
}

export function BoardManageActions({ board, onChanged }: { board: ArchiveBoardInfo; onChanged: () => void }) {
  const t = useTranslations("boardArchive")
  const [copying, setCopying] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const live = board.isActive !== false
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setCopying(true)} data-testid="board-copy-open">
        <Copy className="h-4 w-4" /> {t("copy")}
      </Button>
      {live && (
        <Button variant="outline" size="sm" onClick={() => setConfirming(true)} data-testid="board-archive-open">
          <Archive className="h-4 w-4" /> {t("toArchive")}
        </Button>
      )}
      {copying && <BoardCopyDialog boardId={board.id} open onClose={() => setCopying(false)} />}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        confirmVariant="default"
        icon={<Archive className="h-5 w-5 text-muted-foreground" />}
        title={t(board.isDepartment ? "confirmFolderTitle" : "confirmBoardTitle", { name: board.name })}
        description={t(board.isDepartment ? "confirmFolderText" : "confirmBoardText")}
        confirmLabel={t("toArchive")}
        onConfirm={async () => {
          const res = await fetch(`/api/v1/divisions/${encodeURIComponent(board.id)}`, { method: "DELETE", credentials: "include" })
          if (!res.ok) {
            const json = await res.json().catch(() => ({}))
            throw new Error(json?.error || t("failed"))
          }
          announceBoardsChanged()
          onChanged()
        }}
      />
    </>
  )
}

/** «since 3 December 2026 · Nazrin»; boards archived before 2026-12-03 carry no date. */
export function archivedWhen(
  t: (key: "when" | "whenBy" | "whenUnknown", values?: Record<string, string>) => string,
  board: Pick<ArchiveBoardInfo, "archivedAt" | "archivedBy">,
  locale: string,
): string {
  const date = board.archivedAt ? formatDate(board.archivedAt, locale, { day: "numeric", month: "long", year: "numeric" }) : ""
  if (!date) return t("whenUnknown")
  return board.archivedBy ? t("whenBy", { date, name: board.archivedBy.name }) : t("when", { date })
}

/** The strip over an archived folder or board (or a section of an archived folder). */
export function ArchivedBoardBanner({ entry, current, canManage, onChanged }: {
  entry: ArchiveBoardInfo
  current: ArchiveBoardInfo
  canManage: boolean
  onChanged: () => void
}) {
  const t = useTranslations("boardArchive")
  const locale = useLocale()
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const when = archivedWhen(t, entry, locale)
  const own = entry.id === current.id

  async function restore() {
    setRestoring(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/divisions/${encodeURIComponent(entry.id)}/restore`, { method: "POST", credentials: "include" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json?.error || t("failed")); return }
      announceBoardsChanged()
      onChanged()
    } catch {
      setError(t("failed"))
    } finally {
      setRestoring(false)
    }
  }

  return (
    <div
      role="status"
      data-testid="board-archived-banner"
      className="mx-5 mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <span className="font-medium">
          {own ? t(entry.isDepartment ? "bannerFolder" : "bannerBoard", { when }) : t("bannerInFolder", { name: entry.name, when })}
        </span>{" "}
        <span className="opacity-80">{t("bannerHint")}</span>{" "}
        <Link href="/boards/archive" className="underline underline-offset-2">{t("pageLink")}</Link>
        {error && <p role="alert" className="mt-1 text-red-700 dark:text-red-300">{error}</p>}
      </div>
      {canManage && (
        <Button variant="outline" size="sm" onClick={restore} disabled={restoring} data-testid="board-restore">
          {restoring ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArchiveRestore className="h-4 w-4" />}
          {own ? t("restore") : t("restoreFolder")}
        </Button>
      )}
    </div>
  )
}
