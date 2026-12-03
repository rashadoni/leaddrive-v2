"use client"

/**
 * «Создать копию» — the window that copies a folder (with its boards) or one
 * board, empty (owner, 2026-12-03; src/lib/tasks/board-copy.ts and
 * POST /api/v1/divisions/[id]/copy). It starts from a find → replace over the
 * names and keys — a year in the names already moved on — and every name and
 * key stays editable. «Убрать в архив» is off: a copy is not a goodbye.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Loader2, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  copyRowProblems,
  planCopy,
  suggestReplacements,
  BOARD_KEY_MAX,
  BOARD_NAME_MAX,
  type CopyPlanRow,
  type Replacement,
} from "@/lib/tasks/board-copy"
import { announceBoardsChanged } from "@/lib/tasks/boards-changed"

interface PreviewBoard { id: string; name: string; key: string; isDepartment: boolean; columns: string[]; tasks: number }
export interface CopyPreview {
  source: { id: string; name: string; key: string; isDepartment: boolean; isActive: boolean; folder: { id: string; name: string } | null }
  boards: PreviewBoard[]
  people: number
  denials: number
  takenKeys: string[]
}

type Override = { name?: string; key?: string }

export function BoardCopyDialog({ boardId, open, onClose }: { boardId: string; open: boolean; onClose: () => void }) {
  const t = useTranslations("boardCopy")
  const router = useRouter()
  const [preview, setPreview] = useState<CopyPreview | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [pairs, setPairs] = useState<Replacement[]>([])
  const [overrides, setOverrides] = useState<Record<string, Override>>({})
  const [copyAccess, setCopyAccess] = useState(true)
  const [copySettings, setCopySettings] = useState(true)
  const [archiveSource, setArchiveSource] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoadFailed(false)
    setPreview(null)
    const json = await fetch(`/api/v1/divisions/${encodeURIComponent(boardId)}/copy`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
    if (!json?.data) { setLoadFailed(true); return }
    const data = json.data as CopyPreview
    setPreview(data)
    const suggested = suggestReplacements(data.boards)
    setPairs(suggested.length > 0 ? suggested : [{ from: "", to: "" }])
    setOverrides({})
  }, [boardId])

  useEffect(() => { if (open) void load() }, [open, load])

  const rows: CopyPlanRow[] = useMemo(() => {
    if (!preview) return []
    return planCopy(preview.boards, pairs, preview.takenKeys).map((row) => ({
      ...row,
      name: overrides[row.sourceId]?.name ?? row.name,
      key: overrides[row.sourceId]?.key ?? row.key,
    }))
  }, [preview, pairs, overrides])
  const problems = useMemo(() => copyRowProblems(rows, preview?.takenKeys ?? []), [rows, preview])
  const blocked = rows.length === 0 || problems.some(Boolean)

  const setPair = (index: number, patch: Partial<Replacement>) =>
    setPairs((current) => current.map((pair, i) => (i === index ? { ...pair, ...patch } : pair)))
  const edit = (sourceId: string, patch: Override) =>
    setOverrides((current) => ({ ...current, [sourceId]: { ...current[sourceId], ...patch } }))

  async function submit() {
    if (!preview || blocked || saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/divisions/${encodeURIComponent(boardId)}/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          boards: rows.map((row) => ({ sourceId: row.sourceId, name: row.name.trim(), key: row.key.trim().toUpperCase() })),
          copyAccess,
          copySettings,
          archiveSource,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (json?.code === "TREE_CHANGED") { setError(t("treeChanged")); void load(); return }
        if (json?.code === "KEY_TAKEN") { setError(json.key ? t("keyTakenNamed", { key: json.key }) : t("keyTaken")); return }
        setError(json?.error || t("failed"))
        return
      }
      announceBoardsChanged()
      onClose()
      router.push(`/boards/${json.data.id}`)
    } catch {
      setError(t("failed"))
    } finally {
      setSaving(false)
    }
  }

  const root = rows[0]
  const sections = rows.slice(1)
  const twoColumns = sections.length > 6
  const half = Math.ceil(sections.length / 2)
  const columnsLine = preview?.boards.find((board) => board.columns.length > 0)?.columns.join(" · ")
  const tasks = preview?.boards.reduce((sum, board) => sum + board.tasks, 0) ?? 0

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }} widthClassName="max-w-5xl" maxHeightClassName="max-h-[94vh]">
      <DialogHeader>
        <DialogTitle>{preview ? t("title", { name: preview.source.name }) : t("titleLoading")}</DialogTitle>
        <DialogDescription>{preview?.source.isDepartment ? t("leadFolder") : t("leadBoard")}</DialogDescription>
      </DialogHeader>
      <DialogContent>
        {!preview ? (
          loadFailed ? (
            <p className="text-sm text-red-600">{t("loadFailed")}</p>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>
          )
        ) : (
          <div data-testid="board-copy-form">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{t("replaceLabel")}</span>
              {pairs.map((pair, index) => (
                <span key={index} className="inline-flex items-center gap-1" data-testid="board-copy-pair">
                  <input
                    value={pair.from}
                    onChange={(e) => setPair(index, { from: e.target.value })}
                    aria-label={t("replaceFrom")}
                    placeholder={t("replaceFromPlaceholder")}
                    className="h-8 w-24 rounded-md border bg-muted px-2 text-sm font-semibold"
                  />
                  <span className="text-muted-foreground">→</span>
                  <input
                    value={pair.to}
                    onChange={(e) => setPair(index, { to: e.target.value })}
                    aria-label={t("replaceTo")}
                    placeholder={t("replaceToPlaceholder")}
                    className="h-8 w-24 rounded-md border bg-background px-2 text-sm font-semibold"
                  />
                  {pairs.length > 1 && (
                    <button type="button" onClick={() => setPairs((current) => current.filter((_, i) => i !== index))} aria-label={t("removePair")} className="rounded p-1 text-muted-foreground hover:bg-muted">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </span>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setPairs((current) => [...current, { from: "", to: "" }])}>
                <Plus className="h-3.5 w-3.5" /> {t("addPair")}
              </Button>
            </div>
            <p className="mb-3 text-xs text-muted-foreground">{t("replaceHint")}</p>

            <div className="rounded-md border px-3 py-2">
              <RowHead />
              {root && <Row row={root} source={preview.boards[0]} problem={problems[0]} strong onEdit={edit} />}
              {sections.length > 0 && (
                <div className={`mt-1 border-t pt-1 ${twoColumns ? "grid gap-x-6 lg:grid-cols-2" : ""}`}>
                  {(twoColumns ? [sections.slice(0, half), sections.slice(half)] : [sections]).map((part, column) => (
                    <div key={column}>
                      {part.map((row, i) => {
                        const index = 1 + (column === 0 ? 0 : half) + i
                        return <Row key={row.sourceId} row={row} source={preview.boards[index]} problem={problems[index]} onEdit={edit} />
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <div className="rounded-md border px-3 py-2">
                <div className="mb-1 text-sm font-semibold">{t("whatTitle")}</div>
                <Check checked disabled label={t("whatColumns")} hint={columnsLine} />
                <Check checked={copyAccess} onChange={setCopyAccess} label={t("whatAccess")} hint={t("whatAccessHint", { people: preview.people, denials: preview.denials })} testId="board-copy-access" />
                <Check checked={copySettings} onChange={setCopySettings} label={t("whatSettings")} testId="board-copy-settings" />
                <p className="pt-1 text-xs text-muted-foreground">{t("notCopied", { count: tasks })}</p>
              </div>
              <div className="rounded-md border px-3 py-2">
                <div className="mb-1 text-sm font-semibold">{t("sourceTitle")}</div>
                <Check
                  checked={archiveSource}
                  onChange={setArchiveSource}
                  disabled={!preview.source.isActive}
                  label={t("archiveSource", { name: preview.source.name })}
                  testId="board-copy-archive-source"
                />
                <p className="pl-6 text-xs text-muted-foreground">{preview.source.isActive ? t("archiveSourceHint") : t("sourceAlreadyArchived")}</p>
              </div>
            </div>
            {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
          </div>
        )}
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button onClick={submit} disabled={!preview || blocked || saving} data-testid="board-copy-submit">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("submit", { count: rows.length })}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

const GRID = "grid grid-cols-[minmax(0,10rem)_0.75rem_minmax(0,1fr)_7.5rem] items-center gap-1.5"

function RowHead() {
  const t = useTranslations("boardCopy")
  return (
    <div className={`${GRID} pb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground`}>
      <span>{t("was")}</span><span /><span>{t("becomes")}</span><span>{t("key")}</span>
    </div>
  )
}

function Row({ row, source, problem, strong = false, onEdit }: {
  row: CopyPlanRow
  source: PreviewBoard | undefined
  problem: string | null
  strong?: boolean
  onEdit: (sourceId: string, patch: Override) => void
}) {
  const t = useTranslations("boardCopy")
  return (
    <div className="py-[3px]" data-testid="board-copy-row">
      <div className={GRID}>
        <span className={`truncate text-xs ${strong ? "font-semibold" : "text-muted-foreground"}`} title={source ? `${source.name} · ${source.key}` : undefined}>{source?.name}</span>
        <span className="text-[11px] text-muted-foreground">→</span>
        <input
          value={row.name}
          onChange={(e) => onEdit(row.sourceId, { name: e.target.value })}
          maxLength={BOARD_NAME_MAX}
          aria-label={t("nameFor", { name: source?.name ?? "" })}
          className={`h-7 w-full rounded-md border bg-background px-2 text-sm ${strong ? "font-semibold" : ""} ${problem === "nameEmpty" ? "border-red-400" : ""}`}
        />
        <input
          value={row.key}
          onChange={(e) => onEdit(row.sourceId, { key: e.target.value.toUpperCase() })}
          maxLength={BOARD_KEY_MAX}
          aria-label={t("keyFor", { name: source?.name ?? "" })}
          className={`h-7 w-full rounded-md border bg-background px-2 text-xs uppercase ${problem && problem !== "nameEmpty" ? "border-red-400" : ""}`}
        />
      </div>
      {problem && <p className="pl-[10.5rem] text-[11px] text-red-600">{t(`problem.${problem}`)}</p>}
    </div>
  )
}

function Check({ checked, onChange, disabled = false, label, hint, testId }: {
  checked: boolean
  onChange?: (value: boolean) => void
  disabled?: boolean
  label: string
  hint?: string
  testId?: string
}) {
  return (
    <label className={`flex items-start gap-2 py-1 text-sm ${disabled ? "opacity-70" : "cursor-pointer"}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled || !onChange}
        onChange={(e) => onChange?.(e.target.checked)}
        data-testid={testId}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
      />
      <span><span className="font-medium">{label}</span>{hint ? <span className="text-muted-foreground"> — {hint}</span> : null}</span>
    </label>
  )
}
