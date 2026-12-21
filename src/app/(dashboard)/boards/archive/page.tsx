"use client"

/**
 * «Архив досок» — /boards/archive (owner, 2026-12-03; src/lib/tasks/board-archive.ts).
 * Every folder and board taken off the main list: each opens and works as
 * before, and a board admin brings it back with «Вернуть из архива». A folder
 * is one entry with the sections that went with it; a section archived on its
 * own names the folder it still stands in. Only what the person may open is
 * listed — GET /api/v1/divisions filters by board access.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Archive, ArchiveRestore, ArrowRight, Columns3, FolderTree, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { archivedWhen } from "@/components/boards/board-archive-controls"
import { archiveRoots } from "@/lib/tasks/board-archive"
import { announceBoardsChanged } from "@/lib/tasks/boards-changed"

interface ArchivedBoard {
  id: string
  key: string
  name: string
  color: string | null
  isDepartment?: boolean
  isActive?: boolean
  parentDivisionId?: string | null
  archivedAt?: string | null
  archivedBy?: { id: string; name: string } | null
  _count?: { tasks?: number } | null
}

export default function BoardsArchivePage() {
  const t = useTranslations("boardArchive")
  const tBoard = useTranslations("board")
  const [all, setAll] = useState<ArchivedBoard[] | null>(null)
  const [canManage, setCanManage] = useState(false)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    const json = await fetch("/api/v1/divisions?archived=include", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
    if (!Array.isArray(json?.data?.divisions)) { setFailed(true); return }
    setAll(json.data.divisions)
    setCanManage(json.data.canManageBoards === true)
  }, [])
  useEffect(() => { void load() }, [load])

  const entries = useMemo(() => {
    if (!all) return []
    const archived = all.filter((board) => board.isActive === false)
    const time = (board: ArchivedBoard) => (board.archivedAt ? Date.parse(board.archivedAt) : 0)
    return archiveRoots(archived)
      .map((root) => ({
        root,
        sections: archived.filter((board) => board.parentDivisionId === root.id),
        folder: root.parentDivisionId ? all.find((board) => board.id === root.parentDivisionId) ?? null : null,
      }))
      .sort((a, b) => time(b.root) - time(a.root) || a.root.name.localeCompare(b.root.name))
  }, [all])

  return (
    <div className="p-6">
      <Link href="/boards" className="text-xs font-medium text-muted-foreground hover:underline">{tBoard("boardsTitle")}</Link>
      <div className="mb-1 mt-0.5 flex items-center gap-2">
        <Archive className="h-6 w-6 text-primary" />
        <h1 className="text-2xl font-bold">{t("pageTitle")}</h1>
      </div>
      <p className="mb-6 max-w-3xl text-sm text-muted-foreground">{t("pageLead")}</p>

      {failed ? (
        <p className="text-sm text-red-600" role="alert">{t("loadFailed")}</p>
      ) : !all ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {tBoard("loading")}</p>
      ) : entries.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground" data-testid="boards-archive-empty">
          {t("empty")}
        </div>
      ) : (
        <div className="space-y-3" data-testid="boards-archive-list">
          {entries.map((entry) => (
            <ArchiveEntry key={entry.root.id} {...entry} canManage={canManage} onRestored={() => { announceBoardsChanged(); void load() }} />
          ))}
        </div>
      )}
    </div>
  )
}

function ArchiveEntry({ root, sections, folder, canManage, onRestored }: {
  root: ArchivedBoard
  sections: ArchivedBoard[]
  folder: ArchivedBoard | null
  canManage: boolean
  onRestored: () => void
}) {
  const t = useTranslations("boardArchive")
  const tBoard = useTranslations("board")
  const locale = useLocale()
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const since = t("inArchive", { when: archivedWhen(t, root, locale) })
  const tasks = [root, ...sections].reduce((sum, board) => sum + (board._count?.tasks ?? 0), 0)

  async function restore() {
    setRestoring(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/divisions/${encodeURIComponent(root.id)}/restore`, { method: "POST", credentials: "include" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json?.error || t("failed")); return }
      onRestored()
    } catch {
      setError(t("failed"))
    } finally {
      setRestoring(false)
    }
  }

  const Icon = root.isDepartment ? FolderTree : Columns3
  return (
    <div className="rounded-lg border bg-card" data-testid="boards-archive-entry">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="rounded px-2 py-0.5 text-xs font-bold tracking-wide text-white" style={{ background: root.color || "#6554C0" }}>{root.key}</span>
        <div className="min-w-0">
          <div className="font-semibold">{root.name}</div>
          <div className="text-xs text-muted-foreground">
            {since}
            {" · "}
            {root.isDepartment ? `${tBoard("sectionCount", { count: sections.length })} · ` : ""}
            {tBoard("taskCount", { count: tasks })}
            {folder ? ` · ${t("inFolder", { name: folder.name })}` : ""}
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/boards/${root.id}`} data-testid="boards-archive-open">{t("open")} <ArrowRight className="h-3.5 w-3.5" /></Link>
          </Button>
          {canManage && (
            <Button variant="outline" size="sm" onClick={restore} disabled={restoring} data-testid="boards-archive-restore">
              {restoring ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArchiveRestore className="h-4 w-4" />} {t("restore")}
            </Button>
          )}
        </div>
      </div>
      {sections.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t px-4 py-2.5">
          {sections.map((section) => (
            <Link
              key={section.id}
              href={`/boards/${section.id}`}
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: section.color || "#6554C0" }} />
              {section.name}
              <span className="tabular-nums opacity-70">{section._count?.tasks ?? 0}</span>
            </Link>
          ))}
        </div>
      )}
      {error && <p role="alert" className="border-t px-4 py-2 text-sm text-red-600">{error}</p>}
    </div>
  )
}
