"use client"

import { useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Loader2, Search } from "lucide-react"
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
import { WALL_BLOCK_ORDER, WALL_MODULES, foldWallText, moduleIconSrc } from "@/lib/module-wall"
import { modulesRequiring } from "@/lib/tenant-module-access"

/**
 * The tenant's modules, every one of them, on or off (owner 2026-12-13: «модули которые
 * добавляю не добавляются или вообще не видны»). The old picker kept the switched-off ones
 * in a line of small chips at its foot and waited for a «Save» at the top of a page several
 * screens long. Here a switch is the save, and what it shows is what the client gets.
 */

interface Tile {
  section: TenantModuleSection
  wallId: string
  ids: string[]
}

const wallByGroup = new Map(WALL_MODULES.flatMap((def) => (def.groups ?? []).map((group) => [group, def] as const)))

const TILES = WALL_BLOCK_ORDER.flatMap((block) => TENANT_MODULE_SECTIONS.flatMap((section): (Tile & { industry: boolean })[] => {
  const wall = wallByGroup.get(section.group)
  if ((wall?.block ?? "industry") !== block) return []
  return [{
    section, wallId: wall?.id ?? `group:${section.group}`, ids: section.controls.map((control) => control.id), industry: block === "industry",
  }]
}))

// Two even grids rather than one per wall block: a block of one or four modules leaves holes in the row.
const BLOCKS = [
  { block: "main", tiles: TILES.filter((tile) => !tile.industry) },
  { block: "industry", tiles: TILES.filter((tile) => tile.industry) },
] as const

type Notice = { tile: string; kind: "saved" | "error"; on: boolean; text?: string }

export function TenantModulesCard({ tenantId, initial }: { tenantId: string; initial: TenantModuleSelection }) {
  const t = useTranslations("admin.modulesCard")
  const tNav = useTranslations("nav")
  const tWall = useTranslations("moduleWall")
  const [selection, setSelection] = useState(initial)
  const [query, setQuery] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)
  const inFlight = useRef(false)

  const groupName = (group: string) => tNav(`groups.${group}`)
  const isOn = (tile: Tile) => tile.section.controls.some((control) => isTenantModuleSelected(selection, control))
  const onCount = TILES.filter(isOn).length

  const needle = foldWallText(query.trim())
  const visible = useMemo(() => BLOCKS.map((entry) => ({
    ...entry,
    tiles: entry.tiles.filter((tile) => {
      if (!needle) return true
      const words = [tNav(`groups.${tile.section.group}`), ...tile.section.items.map((item) => tNav(item.tKey))]
      if (!tile.wallId.startsWith("group:")) words.push(tWall(`modules.${tile.wallId}.name`), tWall(`modules.${tile.wallId}.desc`))
      return words.some((word) => foldWallText(word).includes(needle))
    }),
  })).filter((entry) => entry.tiles.length > 0), [needle, tNav, tWall])

  async function change(tile: string, ids: string[], enabled: boolean) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(tile)
    setNotice(null)
    try {
      const response = await fetch(`/api/v1/admin/tenants/${tenantId}/modules`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, enabled }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(body?.data?.features)) {
        const text = body?.code === "MODULE_REQUIRED"
          ? t("requiredBy", { modules: (body.requiredBy as string[]).map(moduleName).join(", ") })
          : t("failed")
        setNotice({ tile, kind: "error", on: enabled, text })
        return
      }
      setSelection(body.data)
      setNotice({ tile, kind: "saved", on: enabled })
    } catch {
      setNotice({ tile, kind: "error", on: enabled, text: t("failed") })
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }

  function moduleName(id: string) {
    const section = TENANT_MODULE_SECTIONS.find((entry) => entry.controls.some((control) => control.id === id))
    return section ? groupName(section.group) : id
  }

  const allIds = [...TENANT_MODULE_CONTROLS.map((control) => control.id), ...TENANT_PAGE_FEATURES]

  return (
    <Card id="modules" className="scroll-mt-6 p-5" data-tenant-module-picker>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-lg font-semibold">{t("title")}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            <span className="font-medium text-foreground" data-module-count>{t("count", { on: onCount, total: TILES.length })}</span>
            {" · "}{t("hint")}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("search")}
              aria-label={t("search")}
              className="pl-9"
            />
          </div>
          {confirmAll ? null : (
            <Button type="button" variant="outline" className="h-10" disabled={busy !== null || onCount === TILES.length} onClick={() => setConfirmAll(true)}>
              {busy === "all" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {t("enableAll")}
            </Button>
          )}
        </div>
      </div>
      {confirmAll ? (
        // One press would hand a client everything we sell, at once: asked first.
        <div className="mt-4 flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between" data-confirm-all>
          <p className="text-sm">{t("enableAllAsk", { count: TILES.length - onCount })}</p>
          <div className="flex gap-2">
            <Button type="button" onClick={() => { setConfirmAll(false); void change("all", allIds, true) }}>{t("enableAll")}</Button>
            <Button type="button" variant="outline" onClick={() => setConfirmAll(false)}>{t("cancel")}</Button>
          </div>
        </div>
      ) : null}
      {notice?.tile === "all" ? (
        <p role="status" className={`mt-3 text-sm ${notice.kind === "saved" ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}`}>
          {notice.kind === "saved" ? t("savedOn") : notice.text}
        </p>
      ) : null}

      {visible.length === 0 ? (
        <p className="mt-6 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{t("nothing", { query })}</p>
      ) : null}

      <div className="mt-5 space-y-6">
        {visible.map(({ block, tiles: blockTiles }) => (
          <section key={block}>
            {block === "industry" ? <h3 className="mb-2 text-sm font-medium text-muted-foreground">{tWall("blocks.industry")}</h3> : null}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {blockTiles.map((tile) => {
                const { section } = tile
                const on = isOn(tile)
                const name = groupName(section.group)
                const needed = on ? tile.ids.flatMap((id) => modulesRequiring(selection, id)) : []
                // A second control (the field tools) or a page with its own switch: shown once the module is on.
                const extras = !on ? [] : [
                  ...section.controls.slice(1).map((control) => ({
                    id: control.id as string, label: t("fieldTools"), on: isTenantModuleSelected(selection, control),
                  })),
                  ...section.items.flatMap((item) => item.feature
                    ? [{ id: item.feature, label: tNav(item.tKey), on: isTenantModulePageEnabled(selection, item) }] : []),
                ]
                return (
                  <div
                    key={section.group}
                    data-module-group={section.group}
                    className={`flex flex-col rounded-xl border p-4 transition-colors ${on ? "bg-card shadow-sm" : "border-dashed bg-muted/30"}`}
                  >
                    <div className="flex items-start gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={moduleIconSrc(tile.wallId)} alt="" width={36} height={36} className={`h-9 w-9 shrink-0 ${on ? "" : "opacity-40 grayscale"}`} />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold leading-5">{name}</p>
                        {tile.wallId.startsWith("group:") ? null : (
                          <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{tWall(`modules.${tile.wallId}.desc`)}</p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Switch
                          checked={on}
                          disabled={busy !== null || needed.length > 0}
                          aria-label={name}
                          onCheckedChange={(enabled) => change(section.group, tile.ids, enabled)}
                        />
                        <span className={`text-xs ${on ? "font-medium text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}>
                          {busy === section.group ? t("saving") : on ? t("on") : t("off")}
                        </span>
                      </div>
                    </div>

                    {needed.length > 0 ? (
                      <p className="mt-3 text-xs text-muted-foreground">{t("requiredBy", { modules: needed.map(moduleName).join(", ") })}</p>
                    ) : null}

                    {extras.length > 0 ? (
                      <div className="mt-3 space-y-2 border-t pt-3">
                        {extras.map((extra) => (
                          <label key={extra.id} data-module-extra={extra.id} className="flex items-center justify-between gap-3 text-sm">
                            <span className={extra.on ? "" : "text-muted-foreground"}>{extra.label}</span>
                            <Switch
                              checked={extra.on}
                              disabled={busy !== null}
                              aria-label={extra.label}
                              onCheckedChange={(enabled) => change(section.group, [extra.id], enabled)}
                            />
                          </label>
                        ))}
                      </div>
                    ) : null}

                    {notice?.tile === section.group ? (
                      <p
                        role="status"
                        className={`mt-3 flex items-start gap-1.5 text-sm ${notice.kind === "saved" ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}`}
                      >
                        {notice.kind === "saved" ? <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : null}
                        {notice.kind === "saved" ? t(notice.on ? "savedOn" : "savedOff") : notice.text}
                      </p>
                    ) : null}

                    <details className="mt-auto pt-3 text-xs text-muted-foreground">
                      <summary className="w-fit cursor-pointer select-none hover:text-foreground">{t("pages", { count: section.items.length })}</summary>
                      <p className="mt-1.5 leading-5">{[...new Set(section.items.map((item) => tNav(item.tKey)))].join(" · ")}</p>
                    </details>
                  </div>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </Card>
  )
}
