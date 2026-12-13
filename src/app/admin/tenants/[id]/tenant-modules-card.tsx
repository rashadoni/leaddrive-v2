"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from "framer-motion"
import { ChevronDown, ChevronRight, Loader2, Lock, Minus, Plus, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  TENANT_MODULE_CONTROLS,
  TENANT_MODULE_SECTIONS,
  TENANT_PAGE_FEATURES,
  isTenantModulePageEnabled,
  isTenantModuleSelected,
  type TenantModuleSection,
  type TenantModuleSelection,
} from "@/lib/admin-sidebar-catalog"
import { WALL_MODULES, foldWallText, moduleIconSrc } from "@/lib/module-wall"
import { modulesRequiring } from "@/lib/tenant-module-access"

/**
 * The tenant's modules as two places: the client's own menu on the left, in the sidebar's order and
 * colours, and on the right what is not in it yet. «Add» moves a module into the menu, «Remove»
 * moves it back. Owner, 2026-12-13, first: «модули которые добавляю не добавляются или вообще не
 * видны»; then, on a wall of equal tiles with switches: «не понятный, сделай интерактивным и
 * интуитивным». A press is the save, and the menu shown is what the client gets.
 */

interface Entry {
  group: string
  section: TenantModuleSection
  wallId: string
  ids: string[]
  industry: boolean
}

const wallByGroup = new Map(WALL_MODULES.flatMap((def) => (def.groups ?? []).map((group) => [group, def] as const)))

/** In the order of the client's sidebar. */
const ENTRIES: Entry[] = TENANT_MODULE_SECTIONS.map((section) => {
  const wall = wallByGroup.get(section.group)
  return {
    group: section.group,
    section,
    wallId: wall?.id ?? `group:${section.group}`,
    ids: section.controls.map((control) => control.id),
    industry: (wall?.block ?? "industry") === "industry",
  }
})

const ALL_IDS = [...TENANT_MODULE_CONTROLS.map((control) => control.id), ...TENANT_PAGE_FEATURES]

type Notice = { kind: "added" | "removed" | "changed" | "error"; text: string; undo?: { entry: Entry; before: TenantModuleSelection } }

const isOn = (selection: TenantModuleSelection, entry: Entry) =>
  entry.section.controls.some((control) => isTenantModuleSelected(selection, control))

/** The module's switchable parts: its controls and the pages with a flag of their own. */
function partsOf(selection: TenantModuleSelection, entry: Entry): { id: string; on: boolean }[] {
  return [
    ...entry.section.controls.map((control) => ({ id: control.id as string, on: isTenantModuleSelected(selection, control) })),
    ...entry.section.items.flatMap((item) => item.feature ? [{ id: item.feature, on: isTenantModulePageEnabled(selection, item) }] : []),
  ]
}

export function TenantModulesCard({ tenantId, tenantName, initial }: {
  tenantId: string
  tenantName: string
  initial: TenantModuleSelection
}) {
  const t = useTranslations("admin.modulesCard")
  const tNav = useTranslations("nav")
  const tWall = useTranslations("moduleWall")
  const [selection, setSelection] = useState(initial)
  const [query, setQuery] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const [industryOpen, setIndustryOpen] = useState(false)
  const [confirmAll, setConfirmAll] = useState(false)
  const inFlight = useRef(false)
  const freshRow = useRef<HTMLLIElement | null>(null)
  const detailsBox = useRef<HTMLDivElement | null>(null)

  // On a phone the details stand above the menu they were opened from.
  useEffect(() => { if (open) detailsBox.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }) }, [open])
  useEffect(() => { if (fresh) freshRow.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }) }, [fresh])

  const nameOf = (group: string) => tNav(`groups.${group}`)
  const descOf = (entry: Entry) => entry.wallId.startsWith("group:") ? "" : tWall(`modules.${entry.wallId}.desc`)
  const moduleName = (id: string) => {
    const entry = ENTRIES.find((item) => item.ids.includes(id))
    return entry ? nameOf(entry.group) : id
  }

  const needle = foldWallText(query.trim())
  const found = useMemo(() => ENTRIES.filter((entry) => {
    if (!needle) return true
    const words = [tNav(`groups.${entry.group}`), ...entry.section.items.map((item) => tNav(item.tKey))]
    if (!entry.wallId.startsWith("group:")) words.push(tWall(`modules.${entry.wallId}.name`), tWall(`modules.${entry.wallId}.desc`))
    return words.some((word) => foldWallText(word).includes(needle))
  }), [needle, tNav, tWall])

  const inMenu = found.filter((entry) => isOn(selection, entry))
  const toAdd = found.filter((entry) => !isOn(selection, entry))
  const shelf = toAdd.filter((entry) => !entry.industry)
  const industry = toAdd.filter((entry) => entry.industry)
  const menuCount = ENTRIES.filter((entry) => isOn(selection, entry)).length
  const restCount = ENTRIES.length - menuCount

  /** One save; null when it did not happen, with the reason already on the screen. */
  async function save(ids: string[], enabled: boolean): Promise<TenantModuleSelection | null> {
    try {
      const response = await fetch(`/api/v1/admin/tenants/${tenantId}/modules`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, enabled }),
      })
      const body = await response.json().catch(() => null)
      if (response.ok && Array.isArray(body?.data?.features)) {
        setSelection(body.data)
        return body.data
      }
      setNotice({
        kind: "error",
        text: body?.code === "MODULE_REQUIRED"
          ? t("requiredBy", { modules: (body.requiredBy as string[]).map(moduleName).join(", ") })
          : t("failed"),
      })
    } catch {
      setNotice({ kind: "error", text: t("failed") })
    }
    return null
  }

  async function run(key: string, work: () => Promise<void>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(key)
    setNotice(null)
    try {
      await work()
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }

  const add = (entry: Entry) => run(entry.group, async () => {
    const before = selection
    if (!await save(entry.ids, true)) return
    setFresh(entry.group)
    setOpen(null)
    setNotice({ kind: "added", text: t("added", { module: nameOf(entry.group) }), undo: { entry, before } })
  })

  const remove = (entry: Entry) => run(entry.group, async () => {
    const before = selection
    if (!await save(entry.ids, false)) return
    setFresh(null)
    setOpen(null)
    if (entry.industry) setIndustryOpen(true)
    setNotice({ kind: "removed", text: t("removed", { module: nameOf(entry.group) }), undo: { entry, before } })
  })

  const switchPart = (id: string, label: string, enabled: boolean) => run(id, async () => {
    if (await save([id], enabled)) setNotice({ kind: "changed", text: t(enabled ? "partOn" : "partOff", { page: label }) })
  })

  /** Back to exactly what it was: adding a module brings its flagged pages along, so those are set apart. */
  const undo = ({ entry, before }: NonNullable<Notice["undo"]>) => run(entry.group, async () => {
    const wasOn = partsOf(before, entry).filter((part) => part.on).map((part) => part.id)
    const now = await save(wasOn.length > 0 ? wasOn : entry.ids, wasOn.length > 0)
    if (!now) return
    const extra = partsOf(now, entry).filter((part) => part.on && !wasOn.includes(part.id)).map((part) => part.id)
    if (wasOn.length > 0 && extra.length > 0) await save(extra, false)
    setFresh(null)
  })

  const addAll = () => run("all", async () => {
    setConfirmAll(false)
    if (await save(ALL_IDS, true)) setNotice({ kind: "added", text: t("addedAll") })
  })

  const icon = (entry: Entry, size: string) => (
    // The same picture on both sides: it travels from the shelf into the menu.
    <motion.img layoutId={`module-${entry.group}`} src={moduleIconSrc(entry.wallId)} alt="" className={`shrink-0 ${size}`} />
  )

  const shelfTile = (entry: Entry) => (
    <motion.div
      key={entry.group}
      layout="position"
      initial={false}
      exit={{ opacity: 0 }}
      data-shelf-module={entry.group}
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border bg-card p-4 shadow-sm transition-shadow hover:shadow-md"
    >
      {icon(entry, "h-11 w-11")}
      <div className="min-w-32 flex-1">
        <p className="font-semibold leading-5">{nameOf(entry.group)}</p>
        <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{descOf(entry)}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={busy !== null}
        aria-label={t("addLabel", { module: nameOf(entry.group) })}
        onClick={() => add(entry)}
        className="shrink-0"
      >
        {busy === entry.group ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
        {t("add")}
      </Button>
    </motion.div>
  )

  const menuRow = (entry: Entry) => {
    const current = open === entry.group
    const isNew = fresh === entry.group
    return (
      <motion.li key={entry.group} layout="position" ref={isNew ? freshRow : undefined} data-menu-module={entry.group}>
        <button
          type="button"
          aria-expanded={current}
          onClick={() => { setOpen(current ? null : entry.group); setNotice(null) }}
          className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left text-sm font-medium text-white/90 outline-none transition-colors hover:bg-white/[0.1] focus-visible:ring-2 focus-visible:ring-white/60 ${current ? "bg-white/[0.16]" : ""} ${isNew ? "bg-white/[0.1] ring-1 ring-orange-400" : ""}`}
        >
          {/* A light plate: the icons carry dark strokes that would sink into the sidebar. */}
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white">{icon(entry, "h-6 w-6")}</span>
          <span className="min-w-0 flex-1 leading-5">{nameOf(entry.group)}</span>
          {isNew ? <span className="rounded-full bg-orange-500 px-2 py-0.5 text-[11px] font-semibold text-white">{t("new")}</span> : null}
          <ChevronRight className={`h-4 w-4 shrink-0 ${current ? "text-white" : "text-white/40"}`} aria-hidden="true" />
        </button>
      </motion.li>
    )
  }

  const details = (entry: Entry) => {
    const needed = entry.ids.flatMap((id) => modulesRequiring(selection, id))
    const second = entry.section.controls[1]
    const seen = new Set<string>()
    const pages = entry.section.items.filter((item) => {
      if (item.feature || seen.has(item.tKey) || (second && item.control.id === second.id)) return false
      seen.add(item.tKey)
      return true
    })
    const parts = [
      ...entry.section.items.flatMap((item) => item.feature
        ? [{ id: item.feature, label: tNav(item.tKey), on: isTenantModulePageEnabled(selection, item) }] : []),
      ...(second ? [{ id: second.id as string, label: t("fieldTools"), on: isTenantModuleSelected(selection, second) }] : []),
    ]
    return (
      <div className="rounded-2xl border bg-card p-5 shadow-sm" data-module-details={entry.group}>
        <div className="flex items-start gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={moduleIconSrc(entry.wallId)} alt="" className="h-12 w-12 shrink-0" />
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-semibold leading-6">{nameOf(entry.group)}</h3>
            <p className="mt-0.5 text-sm text-muted-foreground">{descOf(entry)}</p>
          </div>
          <Button type="button" variant="ghost" size="sm" aria-label={t("close")} onClick={() => setOpen(null)}><X className="h-4 w-4" /></Button>
        </div>
        {pages.length > 0 ? (
          <>
            <p className="mt-4 text-sm font-medium">{t("pagesTitle")}</p>
            <ul className="mt-2 grid gap-x-6 gap-y-1.5 text-sm text-muted-foreground sm:grid-cols-2 xl:grid-cols-3">
              {pages.map((item) => <li key={item.href}>{tNav(item.tKey)}</li>)}
            </ul>
          </>
        ) : null}
        {parts.length > 0 ? (
          <div className="mt-4 border-t pt-4">
            <p className="text-sm font-medium">{t("partsTitle")}</p>
            {parts.map((part) => (
              <label key={part.id} data-module-part={part.id} className="mt-2 flex min-h-9 items-center gap-3 text-sm">
                <Switch
                  checked={part.on}
                  disabled={busy !== null}
                  aria-label={part.label}
                  onCheckedChange={(enabled) => switchPart(part.id, part.label, enabled)}
                />
                <span className={part.on ? "" : "text-muted-foreground"}>{part.label}</span>
              </label>
            ))}
          </div>
        ) : null}
        <div className="mt-4 border-t pt-4">
          {needed.length > 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t("requiredBy", { modules: needed.map(moduleName).join(", ") })}
            </p>
          ) : (
            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => remove(entry)} className="text-destructive">
              {busy === entry.group ? <Loader2 className="h-4 w-4 animate-spin" /> : <Minus className="h-4 w-4" aria-hidden="true" />}
              {t("remove")}
            </Button>
          )}
        </div>
      </div>
    )
  }

  const opened = ENTRIES.find((entry) => entry.group === open && isOn(selection, entry))

  return (
    <MotionConfig reducedMotion="user" transition={{ type: "spring", stiffness: 260, damping: 30 }}>
      <Card id="modules" className="scroll-mt-6 p-5 sm:p-6" data-tenant-module-picker>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h2 className="text-xl font-semibold">{t("title", { tenant: tenantName })}</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("hint")}</p>
          </div>
          <div className="relative shrink-0 lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("search")} aria-label={t("search")} className="pl-9" />
          </div>
        </div>

        <LayoutGroup id={`modules-${tenantId}`}>
          <div className="mt-5 grid grid-cols-1 items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
            <section aria-label={t("menuTitle")} className="order-2 rounded-2xl bg-sidebar-bg p-3 lg:order-1">
              <div className="flex items-baseline justify-between px-2 pb-2 pt-1">
                <h3 className="text-sm font-semibold text-white">{t("menuTitle")}</h3>
                <span className="text-xs text-white/60" data-module-count>{t("count", { count: menuCount })}</span>
              </div>
              <ul className="space-y-0.5">
                {inMenu.map(menuRow)}
                {needle ? null : (
                  <li className="flex min-h-11 items-center gap-3 px-2 text-sm text-white/60">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={moduleIconSrc("settings")} alt="" className="h-6 w-6" />
                    </span>
                    <span className="flex-1">{nameOf("Settings")}</span>
                    <span className="text-xs">{t("always")}</span>
                  </li>
                )}
              </ul>
              {needle && inMenu.length === 0 ? <p className="px-3 py-3 text-sm text-white/60">{t("notInMenu")}</p> : null}
            </section>

            <section aria-label={t("shelfTitle")} className="order-1 min-w-0 lg:order-2">
              {opened ? <div ref={detailsBox} className="mb-6 scroll-mt-6">{details(opened)}</div> : null}
              <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold">{t("shelfTitle")}</h3>
                {restCount > 1 && !needle && !confirmAll ? (
                  <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => setConfirmAll(true)}>
                    {busy === "all" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {t("addAll")}
                  </Button>
                ) : null}
              </div>
              {confirmAll ? (
                // One press would hand a client everything we sell, at once: asked first.
                <div className="mt-2 flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between" data-confirm-all>
                  <p className="text-sm">{t("addAllAsk", { count: restCount })}</p>
                  <div className="flex shrink-0 gap-2">
                    <Button type="button" onClick={addAll}>{t("addAll")}</Button>
                    <Button type="button" variant="outline" onClick={() => setConfirmAll(false)}>{t("cancel")}</Button>
                  </div>
                </div>
              ) : null}

              {toAdd.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
                  {needle ? t(inMenu.length > 0 ? "alreadyInMenu" : "nothing", { query: query.trim() }) : t("allAdded")}
                </p>
              ) : null}
              {shelf.length > 0 ? (
                <div className="mt-3 grid gap-3 xl:grid-cols-2">
                  <AnimatePresence mode="popLayout">{shelf.map(shelfTile)}</AnimatePresence>
                </div>
              ) : null}

              {industry.length > 0 ? (
                <div className="mt-5">
                  <button
                    type="button"
                    aria-expanded={industryOpen || !!needle}
                    onClick={() => setIndustryOpen((value) => !value)}
                    className="flex min-h-11 items-center gap-2 rounded-md text-sm font-medium outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronDown className={`h-4 w-4 transition-transform ${industryOpen || needle ? "" : "-rotate-90"}`} aria-hidden="true" />
                    {t("industry", { count: industry.length })}
                  </button>
                  {industryOpen || needle ? (
                    <div className="mt-2 grid gap-3 xl:grid-cols-2">
                      <AnimatePresence mode="popLayout">{industry.map(shelfTile)}</AnimatePresence>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          </div>
        </LayoutGroup>

        <div role="status" aria-live="polite" className="pointer-events-none sticky bottom-4 z-10 flex justify-center">
          {notice ? (
            <div
              data-notice={notice.kind}
              className={`pointer-events-auto mt-5 flex max-w-full items-center gap-3 rounded-xl py-2 pl-4 pr-2 text-sm text-white shadow-lg ${notice.kind === "error" ? "bg-red-700" : "bg-zinc-900"}`}
            >
              <span className="leading-5">{notice.text}</span>
              {notice.undo ? (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => undo(notice.undo!)}
                  className="min-h-9 shrink-0 rounded-md px-3 font-semibold text-orange-300 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60"
                >
                  {t("undo")}
                </button>
              ) : null}
              <button type="button" aria-label={t("close")} onClick={() => setNotice(null)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-white/60 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/60">
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : null}
        </div>
      </Card>
    </MotionConfig>
  )
}
