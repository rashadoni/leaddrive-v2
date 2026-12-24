"use client"

/**
 * «Materiallar» — the files and links a company sends to customers (owner 2026-12-23, mock-up
 * docs/mockups/ai-agent-sales-gaps/files.html, screen 1). Tiles on the page, the open one in the panel beside it
 * (components/side-panel — the dashboard's own place, so the page gives way instead of being covered).
 * An administrator changes the library; everybody else sees what may be sent and where it goes.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import { Check, FolderOpen, Loader2, Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { SIDE_PANEL_ID, usePanelPlace } from "@/components/side-panel"
import { MaterialPanel } from "@/components/inbox/materials/material-panel"
import { MaterialPicture } from "@/components/inbox/materials/material-picture"
import { useMaterialWords } from "@/components/inbox/materials/material-words"
import { findMaterials, MATERIAL_KIND_FILTERS, type MaterialKindFilter } from "@/lib/inbox/materials/find"
import type { MaterialView } from "@/lib/inbox/materials/store"
import { cn } from "@/lib/utils"

const ENDPOINT = "/api/v1/inbox/materials"
/** Two columns of tiles still fit beside the panel. */
const PAGE_MIN_WIDTH = 560
const NEW = "new"

function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    if (/auto|scroll/.test(window.getComputedStyle(node).overflowY)) return node
  }
  return null
}

export function MaterialsLibrary() {
  const { t, kindOf, reach } = useMaterialWords()
  const [loaded, setLoaded] = useState<{ materials: MaterialView[]; mayEdit: boolean } | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState("")
  const [kind, setKind] = useState<MaterialKindFilter>("all")
  /** null — closed, «new», or the id of a material. The address says the same (`?material=`). */
  const [open, setOpen] = useState<string | null>(null)
  const [draft, setDraft] = useState(0)
  const [firstFile, setFirstFile] = useState<File | null>(null)
  const [leaving, setLeaving] = useState<{ to: string | null; file: File | null } | null>(null)
  const [over, setOver] = useState(false)
  const grid = useRef<HTMLDivElement>(null)
  const held = useRef<{ id: string; top: number } | null>(null)
  const pushed = useRef(false)
  const dirty = useRef(false)
  const place = usePanelPlace(open !== null, PAGE_MIN_WIDTH)

  const load = useCallback(async () => {
    try {
      const res = await fetch(ENDPOINT, { cache: "no-store" })
      const json = await res.json().catch(() => null) as { data?: { materials: MaterialView[]; mayEdit: boolean } } | null
      if (!res.ok || !json?.data) throw new Error("load-failed")
      setLoaded(json.data)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const tile = (id: string | null) => (id ? [...grid.current?.querySelectorAll<HTMLElement>("[data-material]") ?? []].find((node) => node.dataset.material === id) ?? null : null)
  /** The page changes its width when the panel comes and goes: the pressed tile must not move meanwhile. */
  const hold = (id: string | null) => {
    const row = tile(id)
    held.current = id && row ? { id, top: row.getBoundingClientRect().top } : null
  }
  useLayoutEffect(() => {
    const was = held.current
    held.current = null
    const row = tile(was?.id ?? null)
    const scroller = scrollerOf(row)
    if (was && row && scroller) scroller.scrollTop += row.getBoundingClientRect().top - was.top
  }, [open, place])

  const show = useCallback((next: string | null) => {
    setOpen(next)
    setDraft((n) => n + 1)
  }, [])
  /** The browser's «Back» closes the panel instead of leaving the page. */
  function go(next: string | null, file: File | null = null) {
    dirty.current = false
    hold(next && next !== NEW ? next : open)
    setFirstFile(file)
    const url = new URL(window.location.href)
    if (next) url.searchParams.set("material", next)
    else url.searchParams.delete("material")
    if (next && !open) { pushed.current = true; window.history.pushState(null, "", url) }
    else if (!next && pushed.current) { pushed.current = false; window.history.back() }
    else window.history.replaceState(null, "", url)
    show(next)
  }
  const ask = (next: string | null, file: File | null = null) => {
    if (dirty.current) setLeaving({ to: next, file })
    else go(next, file)
  }

  const now = useRef(open)
  useEffect(() => { now.current = open }, [open])
  useEffect(() => {
    const read = () => {
      const named = new URLSearchParams(window.location.search).get("material")
      if (named === now.current) return
      if (dirty.current) {
        // «Back» over something unsaved: the address returns, and the question is asked.
        const url = new URL(window.location.href)
        if (now.current) url.searchParams.set("material", now.current)
        window.history.pushState(null, "", url)
        pushed.current = true
        setLeaving({ to: named, file: null })
        return
      }
      pushed.current = false
      show(named)
    }
    read()
    window.addEventListener("popstate", read)
    return () => window.removeEventListener("popstate", read)
  }, [show])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty.current) event.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [])
  const setDirty = useCallback((value: boolean) => { dirty.current = value }, [])

  const keys = useRef<(event: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    keys.current = (event) => { if (event.key === "Escape" && open && !leaving && !event.defaultPrevented && !document.querySelector('[role="dialog"], [role="alertdialog"]')) ask(null) }
  })
  useEffect(() => {
    const listen = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener("keydown", listen)
    return () => window.removeEventListener("keydown", listen)
  }, [])

  const materials = useMemo(() => loaded?.materials ?? [], [loaded])
  const shown = useMemo(() => findMaterials(materials, { query, kind }), [materials, query, kind])
  const mayEdit = loaded?.mayEdit ?? false
  const current = open && open !== NEW ? materials.find((row) => row.id === open) ?? null : null
  const panelOpen = open !== null && place !== null && loaded !== null && (open === NEW ? mayEdit : current !== null)
  const empty = loaded !== null && materials.length === 0

  const drop = {
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(true) },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); const file = event.dataTransfer.files[0]; if (file) ask(NEW, file) },
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6" data-testid="materials">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
            {t("title")}
            <HelpButton slug="inbox-materials" variant="label" />
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("lead")}</p>
        </div>
        {/* One filled button at a time: with the panel open that is its «Yadda saxla». */}
        {mayEdit && !empty && <Button variant={panelOpen ? "outline" : undefined} className="w-full shrink-0 sm:w-auto" onClick={() => ask(NEW)} data-testid="material-new"><Plus aria-hidden="true" />{t("add")}</Button>}
      </div>

      {!loaded && !failed && <div className="flex justify-center py-16 text-muted-foreground"><Loader2 aria-label={t("loading")} className="h-5 w-5 animate-spin" /></div>}
      {failed && !loaded && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-5 text-sm">
          <span>{t("loadFailed")}</span><Button variant="outline" size="sm" onClick={() => void load()}>{t("retry")}</Button>
        </div>
      )}

      {empty && (
        <div {...(mayEdit ? drop : {})} className={cn("grid justify-items-center gap-2 rounded-2xl border-2 border-dashed bg-card px-6 py-14 text-center", over && "border-orange-500 bg-orange-50/60 dark:bg-orange-950/20")} data-testid="materials-empty">
          <FolderOpen aria-hidden="true" className="h-8 w-8 text-orange-600" />
          <h2 className="text-lg font-semibold">{t("emptyTitle")}</h2>
          <p className="max-w-xl text-sm text-muted-foreground">{t(mayEdit ? "emptyText" : "emptyTextStaff")}</p>
          {mayEdit && <Button variant={panelOpen ? "outline" : undefined} className="mt-2" onClick={() => ask(NEW)} data-testid="material-new"><Plus aria-hidden="true" />{t("addFirst")}</Button>}
        </div>
      )}

      {loaded && !empty && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-[1_1_16rem] sm:max-w-sm">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label={t("search")} placeholder={t("search")} className="pl-9" value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
            <div className="flex flex-wrap gap-1" role="group" aria-label={t("kinds")}>
              {MATERIAL_KIND_FILTERS.map((option) => {
                const count = option === "all" ? materials.length : materials.filter((row) => row.kind === option).length
                if (option !== "all" && count === 0) return null
                return <Button key={option} size="sm" variant={kind === option ? "selected" : "outline"} aria-pressed={kind === option} onClick={() => setKind(option)}>{t(`filter.${option}`)} <span className="font-normal text-muted-foreground tabular-nums">{count}</span></Button>
              })}
            </div>
          </div>

          <div className="@container">
            <div ref={grid} className="grid grid-cols-2 gap-3 @[560px]:grid-cols-[repeat(auto-fill,minmax(226px,1fr))] @[560px]:gap-4" data-testid="materials-grid">
              {mayEdit && (
                <button
                  type="button"
                  onClick={() => ask(NEW)}
                  {...drop}
                  className={cn("flex min-h-[180px] flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed p-4 text-center text-sm text-muted-foreground transition-colors hover:border-orange-500 hover:bg-orange-50/60 hover:text-foreground dark:hover:bg-orange-950/20", over ? "border-orange-500 bg-orange-50/60 text-foreground dark:bg-orange-950/20" : "border-input")}
                >
                  <Plus aria-hidden="true" className="h-6 w-6 text-orange-600" />
                  <span className="font-semibold text-foreground">{t("addTile")}</span>
                  <span className="hidden text-xs @[560px]:block">{t("addTileHint")}</span>
                </button>
              )}
              {shown.map((row) => {
                const where = reach(row)
                const active = panelOpen && open === row.id
                return (
                  <button
                    key={row.id}
                    type="button"
                    data-material={row.id}
                    aria-pressed={active}
                    onClick={() => ask(active ? null : row.id)}
                    className={cn("flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card text-left text-card-foreground shadow-sm transition-colors hover:border-neutral-400 dark:hover:border-neutral-500", active && "border-orange-500 ring-2 ring-orange-500 hover:border-orange-500")}
                  >
                    <MaterialPicture kind={row.kind} src={row.thumbUrl} label={kindOf(row)} className="aspect-[16/10] w-full" />
                    <span className="flex w-full flex-1 flex-col gap-1 px-3 py-3 @[560px]:px-4">
                      <span className="text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{row.name}</span>
                      <span className="hidden text-[13px] leading-snug text-muted-foreground @[560px]:block">{row.whenToSend}</span>
                      <span className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 pt-2 text-xs">
                        <span className={cn("inline-flex items-center gap-1", where.everywhere ? "text-emerald-700 dark:text-emerald-400" : "text-amber-800 dark:text-amber-300")}>{where.everywhere && <Check aria-hidden="true" className="h-3.5 w-3.5" />}{where.text}</span>
                        <span className="text-muted-foreground">{row.sent && row.sent.customers > 0 ? t("sentTo", { count: row.sent.customers }) : t("notSent")}</span>
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
            {shown.length === 0 && <p role="status" className="py-8 text-center text-sm text-muted-foreground">{t("nothingFound")}</p>}
          </div>
        </>
      )}

      {panelOpen && createPortal(
        <MaterialPanel
          key={open === NEW ? `new-${draft}` : open}
          material={current}
          mayEdit={mayEdit}
          place={place}
          firstFile={firstFile}
          onClose={() => ask(null)}
          onDirty={setDirty}
          onSaved={async (id) => {
            dirty.current = false
            await load()
            if (open === NEW) { setQuery(""); setKind("all"); toast.success(t("added")); go(id) }
          }}
          onDeleted={async (name) => {
            dirty.current = false
            go(null)
            await load()
            toast.success(t("deleted", { name }))
          }}
        />,
        document.getElementById(SIDE_PANEL_ID) ?? document.body,
      )}

      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(next) => { if (!next) setLeaving(null) }}
        title={t("leaveTitle")}
        description={t("leaveText")}
        confirmLabel={t("leave")}
        onConfirm={async () => { const next = leaving; setLeaving(null); if (next) go(next.to, next.file) }}
      />
    </div>
  )
}
