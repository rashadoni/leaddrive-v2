"use client"

/**
 * Saved-view chip bar — Roadmap #20.
 *
 * Sits at the top of a list page. Shows the user's saved views as
 * clickable chips, plus a "Save current as…" button that captures the
 * page's current filter state into a new view.
 *
 * The bar is entity-agnostic: the consumer page tells it
 *   - `entityType` so we know which views to fetch
 *   - `currentFilters` — the live filter state to snapshot on save
 *   - `onApply(view)` — called when a chip is clicked
 *
 * The consumer interprets the JSON filters when applying — this component
 * doesn't know what tasks-vs-leads filters mean.
 */

import { useEffect, useRef, useState, useCallback, type ReactNode } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Star, StarOff, Plus, X, Save, Trash2, Globe, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"
import type { SavedViewEntityType } from "@/lib/saved-views/entity-types"
import { sharedGetJson } from "@/lib/client/shared-get"

export interface SavedView {
  id: string
  organizationId: string
  userId: string
  entityType: string
  name: string
  filters: Record<string, unknown>
  isDefault: boolean
  isShared: boolean
  sortOrder: number
  createdAt: string
  user?: { id: string; name: string } | null
}

interface Props {
  // Imported from `@/lib/saved-views/entity-types` so adding a new entity
  // is a one-line change in the shared const, not a sync chore between
  // here and the server route.
  entityType: SavedViewEntityType
  /** Current filter state — captured into a new view on Save */
  currentFilters: Record<string, unknown>
  /** Called when the user clicks a view chip. The page applies the filters. */
  onApply: (view: SavedView) => void
  /** Called once on mount with the default view (if any) so the page can auto-apply it. */
  onDefaultLoad?: (view: SavedView) => void
  /**
   * What the person changed that a view remembers — columns, sort — and has not
   * saved: the keys to put into the view. `null`/absent — nothing changed. While
   * set, the bar says so and offers «Сохранить в этот вид» (the applied view,
   * when it is the person's own), «Сохранить как новый вид» and «Вернуть как
   * было». A page that does not pass it gets the bar it always had.
   */
  pendingChange?: Record<string, unknown> | null
  /** «Вернуть как было»: back to the applied view, or to the list's own default. */
  onRevert?: () => void
  /** A view was saved from the current state (into the applied one, or as a new one) — it is the baseline now. */
  onViewSaved?: (view: SavedView) => void
  /** The applied view was deleted. */
  onCleared?: () => void
  /** A control of the page at the end of the chip row (the «Столбцы» button). */
  trailing?: ReactNode
}

export function SavedViewBar({ entityType, currentFilters, onApply, onDefaultLoad, pendingChange, onRevert, onViewSaved, onCleared, trailing }: Props) {
  const { data: session } = useSession()
  const t = useTranslations("savedViews")
  const tc = useTranslations("common")
  const orgId = session?.user?.organizationId
  const currentUserId = session?.user?.id

  const [views, setViews] = useState<SavedView[]>([])
  const [loading, setLoading] = useState(true)
  const [activeViewId, setActiveViewId] = useState<string | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)
  const [draft, setDraft] = useState({ name: "", isDefault: false, isShared: false })
  const [saving, setSaving] = useState(false)
  // The default view is applied once, when the list opens. Reading the views
  // again after a save or a delete must not throw the person back to it.
  const defaultApplied = useRef(false)

  // `shared`: the read on appearing joins the table's own read of the same list
  // (lib/client/shared-get); a re-read after saving or deleting a view reads for itself.
  const fetchViews = useCallback(async (shared = false) => {
    try {
      setLoading(true)
      const url = `/api/v1/saved-views?entityType=${entityType}`
      const json = shared
        ? (await sharedGetJson<{ success?: boolean; data?: SavedView[] }>(url)).json
        : await (await fetch(url, {
            headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
          })).json()
      if (json?.success) {
        // "__"-prefixed names are reserved internal views (e.g. __table_default__,
        // the org-wide column default) — never shown as user chips.
        const arr = (json.data as SavedView[]).filter((v) => !v.name.startsWith("__"))
        setViews(arr)
        const def = arr.find((v) => v.isDefault)
        if (def && onDefaultLoad && !defaultApplied.current) {
          defaultApplied.current = true
          setActiveViewId(def.id)
          onDefaultLoad(def)
        }
      }
    } catch (e) {
      console.error("[saved-views] fetch failed", e)
    } finally {
      setLoading(false)
    }
    // onDefaultLoad ref is stable from parent in practice; including it
    // in deps would re-fire the fetch on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityType, orgId])

  useEffect(() => { void fetchViews(true) }, [fetchViews])

  const handleApply = (view: SavedView) => {
    setActiveViewId(view.id)
    onApply(view)
  }

  const handleSave = async () => {
    if (!draft.name.trim()) {
      toast.error(t("nameRequired"))
      return
    }
    setSaving(true)
    try {
      const res = await fetch("/api/v1/saved-views", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify({
          entityType,
          name: draft.name.trim(),
          filters: currentFilters,
          isDefault: draft.isDefault,
          isShared: draft.isShared,
        }),
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({})))?.error || tc("error")
        throw new Error(err)
      }
      const created = ((await res.json().catch(() => null)) as { data?: SavedView } | null)?.data
      toast.success(t("savedToast"))
      setSaveOpen(false)
      setDraft({ name: "", isDefault: false, isShared: false })
      // The new view is what the list shows now.
      if (created?.id) {
        setActiveViewId(created.id)
        onViewSaved?.(created)
      }
      void fetchViews()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tc("error"))
    } finally {
      setSaving(false)
    }
  }

  /** «Сохранить в этот вид»: the changed keys go into the applied view; its filters stay as saved. */
  const handleSaveInto = async (view: SavedView) => {
    if (!pendingChange) return
    setSaving(true)
    try {
      const filters = { ...view.filters, ...pendingChange }
      const res = await fetch(`/api/v1/saved-views/${view.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify({ filters }),
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({})))?.error || tc("error")
        throw new Error(err)
      }
      toast.success(t("updatedToast"))
      onViewSaved?.({ ...view, filters })
      void fetchViews()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tc("error"))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (view: SavedView, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirm(t("deleteConfirm", { name: view.name }))) return
    try {
      const res = await fetch(`/api/v1/saved-views/${view.id}`, {
        method: "DELETE",
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({})))?.error || tc("error")
        throw new Error(err)
      }
      toast.success(t("deletedToast"))
      if (activeViewId === view.id) {
        setActiveViewId(null)
        onCleared?.()
      }
      void fetchViews()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tc("error"))
    }
  }

  const handleSetDefault = async (view: SavedView, e: React.MouseEvent) => {
    e.stopPropagation()
    const newDefault = !view.isDefault
    try {
      const res = await fetch(`/api/v1/saved-views/${view.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify({ isDefault: newDefault }),
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({})))?.error || tc("error")
        throw new Error(err)
      }
      void fetchViews()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tc("error"))
    }
  }

  if (loading && views.length === 0) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" />
        {t("loading")}
        {trailing && <span className="ml-auto">{trailing}</span>}
      </div>
    )
  }

  const activeView = views.find((view) => view.id === activeViewId) ?? null
  // Only the person's own view is saved into; a colleague's shared view is theirs.
  const ownActiveView = activeView && activeView.userId === currentUserId ? activeView : null

  return (
    <div className="space-y-2">
    <div className="flex items-center gap-2 flex-wrap">
      {views.map((view) => {
        const isActive = view.id === activeViewId
        const canManage = view.userId === currentUserId
        return (
          <button
            key={view.id}
            type="button"
            onClick={() => handleApply(view)}
            className={cn(
              "group/chip inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full border text-xs transition-colors",
              isActive
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-card hover:bg-muted",
            )}
            title={view.isShared ? t("sharedBy", { name: view.user?.name || "—" }) : undefined}
          >
            {view.isDefault && <Star className="h-3 w-3 fill-amber-400 stroke-amber-500" />}
            {view.isShared && <Globe className="h-3 w-3 text-muted-foreground" />}
            <span className="truncate max-w-[140px]">{view.name}</span>
            {canManage && (
              <span className="flex items-center gap-0.5 -mr-1 opacity-0 group-hover/chip:opacity-100 transition-opacity">
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => handleSetDefault(view, e)}
                  className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-700"
                  aria-label={view.isDefault ? t("unsetDefault") : t("setDefault")}
                >
                  {view.isDefault
                    ? <StarOff className="h-3 w-3 text-muted-foreground" />
                    : <Star className="h-3 w-3 text-muted-foreground" />}
                </span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => handleDelete(view, e)}
                  className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/30"
                  aria-label={t("delete")}
                >
                  <Trash2 className="h-3 w-3 text-muted-foreground hover:text-red-500" />
                </span>
              </span>
            )}
          </button>
        )
      })}

      {saveOpen ? (
        <div className="inline-flex items-center gap-1.5 h-8 px-2 rounded-full border border-primary bg-card">
          <input
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            placeholder={t("namePlaceholder")}
            autoFocus
            disabled={saving}
            className="h-6 w-32 px-1 bg-transparent text-xs focus:outline-none placeholder:text-muted-foreground/60"
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleSave()
              if (e.key === "Escape") setSaveOpen(false)
            }}
          />
          <label className="inline-flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={draft.isDefault}
              onChange={(e) => setDraft((d) => ({ ...d, isDefault: e.target.checked }))}
              disabled={saving}
              className="h-3 w-3"
            />
            {t("defaultCheckbox")}
          </label>
          <label className="inline-flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={draft.isShared}
              onChange={(e) => setDraft((d) => ({ ...d, isShared: e.target.checked }))}
              disabled={saving}
              className="h-3 w-3"
            />
            {t("sharedCheckbox")}
          </label>
          <Button
            size="sm"
            disabled={saving || !draft.name.trim()}
            onClick={handleSave}
            className="h-6 px-2 text-xs gap-0.5"
          >
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
          </Button>
          <button
            type="button"
            onClick={() => setSaveOpen(false)}
            disabled={saving}
            className="p-0.5 rounded hover:bg-muted"
            aria-label={tc("cancel")}
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setSaveOpen(true)}
          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-full border border-dashed border-zinc-300 dark:border-zinc-600 text-xs text-muted-foreground hover:bg-muted hover:text-foreground hover:border-zinc-400"
        >
          <Plus className="h-3 w-3" />
          {t("saveCurrent")}
        </button>
      )}
      {trailing && <span className="ml-auto">{trailing}</span>}
    </div>
    {pendingChange && (
      <div
        role="status"
        data-view-changed
        className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-sm dark:border-amber-900/50 dark:bg-amber-950/20"
      >
        <span className="mr-auto">{ownActiveView ? t("changedIn", { name: ownActiveView.name }) : t("changed")}</span>
        {ownActiveView && (
          <Button size="sm" variant="outline" className="h-8" disabled={saving} onClick={() => void handleSaveInto(ownActiveView)}>
            {t("saveInto")}
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-8" disabled={saving} onClick={() => setSaveOpen(true)}>
          {t("saveAsNew")}
        </Button>
        {onRevert && (
          <Button size="sm" variant="ghost" className="h-8" disabled={saving} onClick={onRevert}>
            {t("revert")}
          </Button>
        )}
      </div>
    )}
    </div>
  )
}
