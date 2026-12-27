"use client"

import { useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, Lock, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  TENANT_MODULE_CONTROLS,
  TENANT_MODULE_SECTIONS,
  TENANT_PAGE_FEATURES,
  isTenantModuleSelected,
  type TenantModuleSection,
  type TenantModuleSelection,
} from "@/lib/admin-sidebar-catalog"
import { WALL_BLOCK_ORDER, WALL_MODULES, foldWallText, moduleIconSrc, type WallBlockId } from "@/lib/module-wall"
import { TENANT_AI_SCENARIOS, readTenantAi, type TenantAiChange, type TenantAiMode, type TenantAiState } from "@/lib/tenant-ai-access"
import { modulesRequiring, readTenantModules } from "@/lib/tenant-module-access"
import { companyAddress, type Brand } from "@/lib/brand"
import { StaffDriveMark } from "@/components/staffdrive-logo"
import { TenantAiList } from "./tenant-ai-list"
import { TenantSwitch } from "./tenant-switch"

/**
 * «Что включено у клиента»: one list, one switch, the same everywhere, and the client's menu beside it.
 * The page used to answer the same question four ways — «Add» and «Remove from menu», small switches,
 * on/off pills in the editor, English Approve / Disable at the bottom. Owner, 2026-12-14: «я путаюсь,
 * некоторые переключаются, некоторые on/off, голову сломать можно»; the mock-up — «Да, делай».
 * A press is the save. Anything else that is switched on for a client belongs here, with this switch.
 */

interface Entry {
  group: string
  section: TenantModuleSection
  wallId: string | null
  block: WallBlockId
  ids: string[]
}

const wallByGroup = new Map(WALL_MODULES.flatMap((def) => (def.groups ?? []).map((group) => [group, def] as const)))

/** In the order of the client's sidebar. */
const ENTRIES: Entry[] = TENANT_MODULE_SECTIONS.map((section) => {
  const wall = wallByGroup.get(section.group)
  return {
    group: section.group,
    section,
    wallId: wall?.id ?? null,
    block: wall?.block ?? "industry",
    ids: section.controls.map((control) => control.id),
  }
})

/** Watching other people's pages only: it narrows «Соцмониторинг» and has no page of its own. */
const BRAND_ONLY = "social_brand_protection_only"

/** The module a request is about; the rest are named in `modulesCard.requestNames`. */
const REQUESTED_GROUP: Record<string, string> = {
  "crm-core": "CRM",
  "sales-core": "Sales",
  "brand-monitoring": "Social Monitoring",
  "route-field": "Route & Field",
  personnel: "Personnel",
}

type Filter = "all" | "on" | "off"
type Notice = { kind: "saved" | "error"; text: string; undo?: () => void }

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))

const isOn = (selection: TenantModuleSelection, entry: Entry) =>
  entry.section.controls.some((control) => isTenantModuleSelected(selection, control))

/** Everything the module route switches that is on now. */
const switchedOn = (selection: TenantModuleSelection): string[] => [
  ...TENANT_MODULE_CONTROLS.filter((control) => isTenantModuleSelected(selection, control)).map((control) => control.id as string),
  ...TENANT_PAGE_FEATURES.filter((feature) => selection.features.includes(feature)),
]

export function TenantModulesCard({ tenantId, slug, fromStaffDrive = false, initial, initialAi, requests: initialRequests }: {
  tenantId: string
  /** The company's part of its addresses. */
  slug: string
  /** Registered from staffdrive.app: StaffDrive's client whatever is on (lib/product-line.ts). */
  fromStaffDrive?: boolean
  initial: TenantModuleSelection
  initialAi: TenantAiState
  requests: string[]
}) {
  const t = useTranslations("admin.modulesCard")
  const tAi = useTranslations("admin.aiCard")
  const tNav = useTranslations("nav")
  const tWall = useTranslations("moduleWall")
  const [tab, setTab] = useState<"modules" | "ai">("modules")
  const [selection, setSelection] = useState(initial)
  const [ai, setAi] = useState(initialAi)
  const [requests, setRequests] = useState(initialRequests)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [address, setAddress] = useState<Brand>("leaddrive")
  const [fresh, setFresh] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  // What was pressed and is not answered yet: the switch moves under the finger, not after the server.
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const [pendingAi, setPendingAi] = useState<Record<string, TenantAiMode>>({})
  // Presses are saved one after another, each over what the previous one left.
  const queue = useRef<Promise<void>>(Promise.resolve())
  const latest = useRef(initial)
  const latestAi = useRef(initialAi)
  // A switch pressed twice keeps the second press until that one is answered.
  const presses = useRef<Record<string, number>>({})

  const nameOf = (group: string) => tNav(`groups.${group}`)
  const descOf = (entry: Entry) => entry.wallId ? tWall(`modules.${entry.wallId}.desc`) : ""
  const moduleName = (id: string) => {
    const entry = ENTRIES.find((item) => item.ids.includes(id))
    return entry ? nameOf(entry.group) : id
  }
  const words = { on: t("on"), off: t("off") }

  const entryOn = (entry: Entry) => pending[entry.group] ?? isOn(selection, entry)
  const onCount = ENTRIES.filter(entryOn).length
  // The address decides what the client sees (lib/brand.ts, lib/brand-menu.ts): Personnel opens at both, the rest at
  // LeadDrive's; StaffDrive's own client has its whole menu under StaffDrive's name.
  const personnelOn = ENTRIES.some((entry) => entry.group === "Personnel" && entryOn(entry))
  const staffClient = fromStaffDrive || (personnelOn && onCount === 1)
  const addresses: Brand[] = staffClient ? ["staffdrive"] : personnelOn ? ["leaddrive", "staffdrive"] : ["leaddrive"]
  const at = addresses.includes(address) ? address : addresses[0]
  const personnelOnly = at === "staffdrive" && !staffClient
  const seen = ENTRIES.filter((entry) => entryOn(entry) && (!personnelOnly || entry.group === "Personnel"))
  const aiNow: TenantAiState = {
    assistant: pendingAi.assistant ? pendingAi.assistant === "auto" : ai.assistant,
    modes: { ...ai.modes, ...pendingAi },
  }
  const aiCount = TENANT_AI_SCENARIOS.filter((scenario) => aiNow.modes[scenario.id] !== "off").length

  const needle = foldWallText(query.trim())
  const found = useMemo(() => ENTRIES.filter((entry) => {
    if (!needle) return true
    const texts = [tNav(`groups.${entry.group}`), ...entry.section.items.map((item) => tNav(item.tKey))]
    if (entry.wallId) texts.push(tWall(`modules.${entry.wallId}.name`), tWall(`modules.${entry.wallId}.desc`))
    return texts.some((text) => foldWallText(text).includes(needle))
  }), [needle, tNav, tWall])
  const shown = found.filter((entry) => filter === "all" || (filter === "on") === entryOn(entry))

  const enqueue = (work: () => Promise<void>) => {
    queue.current = queue.current.then(work, work)
    return queue.current
  }
  const isLastPress = (key: string) => {
    presses.current[key] -= 1
    return presses.current[key] === 0
  }
  const hold = (key: string) => { presses.current[key] = (presses.current[key] ?? 0) + 1 }
  const failed = () => setNotice({ kind: "error", text: t("failed") })

  async function call(path: string, method: "PATCH" | "PUT", body: unknown) {
    const response = await fetch(`/api/v1/admin/tenants/${tenantId}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    return { ok: response.ok, body: await response.json().catch(() => null) }
  }

  /** One save; null when it did not happen, with the reason already on the screen. */
  async function save(ids: string[], enabled: boolean): Promise<TenantModuleSelection | null> {
    try {
      const { ok, body } = await call("/modules", "PATCH", { ids, enabled })
      if (ok && Array.isArray(body?.data?.features)) {
        latest.current = body.data
        setSelection(body.data)
        return body.data
      }
      if (body?.code === "MODULE_REQUIRED") {
        setNotice({ kind: "error", text: t("requiredBy", { modules: (body.requiredBy as string[]).map(moduleName).join(", ") }) })
      } else failed()
    } catch {
      failed()
    }
    return null
  }

  /** Back to exactly what it was: a module brings its separate pages along, and they were maybe off. */
  const undoModules = (before: string[], after: string[]) => {
    setNotice(null)
    void enqueue(async () => {
      const held = switchedOn(latest.current)
      const back = before.filter((id) => !after.includes(id))
      let now = held
      if (back.length > 0) {
        const saved = await save(back, true)
        if (!saved) return
        now = switchedOn(saved)
      }
      const away = now.filter((id) => (!held.includes(id) && !back.includes(id)) || (after.includes(id) && !before.includes(id)))
      if (away.length > 0 && !await save(away, false)) return
      setFresh(null)
      setNotice({ kind: "saved", text: t("undone") })
    })
  }

  const press = (key: string, ids: string[], enabled: boolean, text: string) => {
    setNotice(null)
    hold(key)
    setPending((current) => ({ ...current, [key]: enabled }))
    return enqueue(async () => {
      const before = switchedOn(latest.current)
      const saved = await save(ids, enabled)
      if (isLastPress(key)) setPending((current) => without(current, key))
      if (!saved) return
      setNotice({ kind: "saved", text, undo: () => undoModules(before, switchedOn(saved)) })
    })
  }

  const switchEntry = (entry: Entry, enabled: boolean) => {
    const name = nameOf(entry.group)
    setFresh(enabled ? entry.group : null)
    return press(entry.group, entry.ids, enabled, t(enabled ? "added" : "removed", { module: name }))
  }

  const switchPart = (id: string, label: string, enabled: boolean) => {
    const text = t(enabled ? "partOn" : "partOff", { page: label })
    if (id !== BRAND_ONLY) return press(id, [id], enabled, text)
    setNotice(null)
    hold(id)
    setPending((current) => ({ ...current, [id]: enabled }))
    return enqueue(async () => {
      try {
        const { ok, body } = await call("", "PUT", { flagChanges: { [id]: enabled } })
        if (!ok || !body?.data) return failed()
        latest.current = readTenantModules(body.data)
        setSelection(latest.current)
        setNotice({ kind: "saved", text: t(enabled ? "brandOnlyOn" : "brandOnlyOff"), undo: () => void switchPart(id, label, !enabled) })
      } catch {
        failed()
      } finally {
        if (isLastPress(id)) setPending((current) => without(current, id))
      }
    })
  }

  /** One choice or a whole section: one save, and one «Вернуть» for all of it. */
  const switchAi = (changes: TenantAiChange[], title: string, undoing = false) => {
    setNotice(null)
    for (const { id } of changes) hold(`ai:${id}`)
    setPendingAi((current) => ({ ...current, ...Object.fromEntries(changes.map(({ id, mode }) => [id, mode])) }))
    void enqueue(async () => {
      const before = changes.map(({ id }): TenantAiChange => ({ id, mode: latestAi.current.modes[id] ?? (latestAi.current.assistant ? "auto" : "off") }))
      try {
        const { ok, body } = await call("/ai", "PATCH", changes.length === 1 ? changes[0] : { changes })
        if (!ok || !body?.data?.modes) return failed()
        latestAi.current = body.data
        setAi(body.data)
        if (undoing) return setNotice({ kind: "saved", text: t("undone") })
        const { id, mode } = changes[0]
        const onOff = !TENANT_AI_SCENARIOS.some((scenario) => scenario.id === id && scenario.suggest)
        const state = onOff ? (mode === "off" ? words.off : words.on) : tAi(`modes.${mode}`)
        setNotice({ kind: "saved", text: tAi("changed", { title, state }), undo: () => switchAi(before, title, true) })
      } catch {
        failed()
      } finally {
        for (const { id } of changes) if (isLastPress(`ai:${id}`)) setPendingAi((current) => without(current, id))
      }
    })
  }

  // A module already on has had its answer, whoever switched it.
  const waiting = requests.filter((id) => !ENTRIES.some((entry) => entry.group === REQUESTED_GROUP[id] && entryOn(entry)))
  const requestName = (id: string) => REQUESTED_GROUP[id] ? nameOf(REQUESTED_GROUP[id]) : t(`requestNames.${id}`)

  const answerRequest = (id: string, approve: boolean) => {
    const entry = ENTRIES.find((item) => item.group === REQUESTED_GROUP[id])
    if (approve && entry) return void switchEntry(entry, true)
    setNotice(null)
    void enqueue(async () => {
      try {
        const { ok } = await call("/capabilities", "PATCH", { capabilityId: id, action: approve ? "approve" : "reject_request" })
        if (!ok) return failed()
        setRequests((current) => current.filter((item) => item !== id))
        setNotice({ kind: "saved", text: t(approve ? "requestApproved" : "requestRejected", { module: requestName(id) }) })
        if (!approve) return
        // What such a right changes is the server's business: read the client again.
        const answer = await fetch(`/api/v1/admin/tenants/${tenantId}`).then((response) => response.ok ? response.json() : null)
        if (!answer?.data) return
        latest.current = readTenantModules(answer.data)
        latestAi.current = readTenantAi(answer.data)
        setSelection(latest.current)
        setAi(latestAi.current)
      } catch {
        failed()
      }
    })
  }

  const switchModuleOn = (id: string) => {
    const entry = ENTRIES.find((item) => item.ids.includes(id))
    if (entry) void switchEntry(entry, true)
  }

  const icon = (wallId: string | null, size: string) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={moduleIconSrc(wallId ?? "module")} alt="" className={size} />
  )

  const inside = (entry: Entry, on: boolean) => {
    const second = entry.section.controls[1]
    const seen = new Set<string>()
    const pages = entry.section.items.filter((item) => {
      if (item.feature || seen.has(item.tKey) || (second && item.control.id === second.id)) return false
      seen.add(item.tKey)
      return true
    })
    const parts: { id: string; label: string; hint?: string; on: boolean }[] = [
      ...entry.section.items.flatMap((item) => item.feature
        ? [{ id: item.feature, label: tNav(item.tKey), on: selection.features.includes(item.feature) }] : []),
      ...(second ? [{ id: second.id as string, label: t("fieldTools"), on: isTenantModuleSelected(selection, second) }] : []),
      ...(entry.ids.includes("social")
        ? [{ id: BRAND_ONLY, label: t("brandOnly"), hint: t("brandOnlyHint"), on: selection.features.includes(BRAND_ONLY) }] : []),
    ]
    return (
      <div className="mt-3 border-t border-dashed pt-3 sm:ml-14" data-module-details={entry.group}>
        {pages.length > 0 ? (
          <>
            <p className="text-sm text-muted-foreground">{t("pagesTitle")}</p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {pages.map((item) => <li key={item.href} className="rounded-lg bg-muted px-2.5 py-1 text-sm leading-5">{tNav(item.tKey)}</li>)}
            </ul>
          </>
        ) : null}
        {parts.length > 0 ? (
          <div className="mt-3 divide-y border-t">
            {parts.map((part) => (
              <div key={part.id} data-module-part={part.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2">
                <div className="min-w-0 flex-1 basis-60">
                  <p className="font-medium leading-5">{part.label}</p>
                  {part.hint ? <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{part.hint}</p> : null}
                  {on ? null : <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{t("moduleFirst")}</p>}
                </div>
                <TenantSwitch
                  checked={on && (pending[part.id] ?? part.on)}
                  label={part.label}
                  words={words}
                  disabled={!on}
                  onChange={(enabled) => void switchPart(part.id, part.label, enabled)}
                />
              </div>
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  const row = (entry: Entry) => {
    const on = entryOn(entry)
    const needed = on ? entry.ids.flatMap((id) => modulesRequiring(selection, id)) : []
    const expanded = open.has(entry.group)
    return (
      <li key={entry.group} data-module={entry.group} className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {/* A white plate: the icons carry dark strokes that would sink into a dark page. */}
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white ${on ? "" : "opacity-60 grayscale"}`}>
            {icon(entry.wallId, "h-9 w-9")}
          </span>
          <div className="min-w-0 flex-1 basis-44">
            <p className="font-semibold leading-5">{nameOf(entry.group)}</p>
            <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{descOf(entry)}</p>
            {needed.length > 0 ? (
              <p className="mt-0.5 flex items-center gap-1.5 text-sm leading-5 text-muted-foreground">
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {t("requiredBy", { modules: needed.map(moduleName).join(", ") })}
              </p>
            ) : null}
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen((current) => {
                const next = new Set(current)
                if (!next.delete(entry.group)) next.add(entry.group)
                return next
              })}
              className="mt-0.5 flex min-h-9 items-center gap-1 rounded-md text-sm font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t(expanded ? "collapse" : "inside")}
              <ChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
          </div>
          <div className="max-sm:basis-full max-sm:pl-14">
            <TenantSwitch
              checked={on}
              label={nameOf(entry.group)}
              words={words}
              disabled={needed.length > 0}
              onChange={(enabled) => void switchEntry(entry, enabled)}
            />
          </div>
        </div>
        {expanded ? inside(entry, on) : null}
      </li>
    )
  }

  const menuRow = (key: string, label: string, wallId: string | null, isNew: boolean) => (
    <li
      key={key}
      data-menu-module={key}
      className={`flex items-center gap-3 rounded-lg px-2 py-1 text-sm font-medium text-white/90 transition-colors ${isNew ? "bg-white/[0.12] ring-1 ring-orange-400" : ""}`}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white">{icon(wallId, "h-6 w-6")}</span>
      <span className="min-w-0 leading-5">{label}</span>
    </li>
  )

  const modulesTab = (
    <>
      {waiting.map((id) => (
        <div key={id} data-request={id} className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border-2 border-primary p-4">
          <p className="min-w-0 flex-1 basis-60 font-semibold">{t("request", { module: requestName(id) })}</p>
          <div className="flex gap-2">
            <Button type="button" onClick={() => answerRequest(id, true)}>{t("approve")}</Button>
            <Button type="button" variant="outline" onClick={() => answerRequest(id, false)}>{t("reject")}</Button>
          </div>
        </div>
      ))}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0">
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-0 flex-1 basis-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-11 pl-9" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {([["all", ENTRIES.length], ["on", onCount], ["off", ENTRIES.length - onCount]] as const).map(([id, count]) => (
                <button
                  key={id}
                  type="button"
                  data-crm-filter=""
                  data-state={filter === id ? "active" : "inactive"}
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                  className="min-h-11 rounded-lg px-3.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t(`filters.${id}`, { count })}
                </button>
              ))}
            </div>
          </div>
          {WALL_BLOCK_ORDER.map((block) => {
            const entries = shown.filter((entry) => entry.block === block)
            if (entries.length === 0) return null
            return (
              <section key={block} aria-label={tWall(`blocks.${block}`)} className="mt-5">
                <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{tWall(`blocks.${block}`)}</h3>
                <ul className="divide-y rounded-xl border">{entries.map(row)}</ul>
              </section>
            )
          })}
          {shown.length === 0 ? (
            <p className="mt-5 rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
              {needle ? t("nothing", { query: query.trim() }) : t(filter === "off" ? "allOn" : "allOff")}
            </p>
          ) : null}
        </div>

        <aside aria-label={t("menuTitle")} className="rounded-2xl bg-sidebar-bg p-3 lg:sticky lg:top-6">
          <h3 className="px-2 pt-1 text-sm font-semibold text-white">{t("menuTitle")}</h3>
          <div role="group" aria-label={t("menuTitle")} className="mt-2 flex gap-1 px-1">
            {addresses.map((brand) => (
              <button
                key={brand}
                type="button"
                data-address={brand}
                aria-pressed={at === brand}
                onClick={() => setAddress(brand)}
                className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${at === brand ? "bg-white/15 text-white" : "text-white/65 hover:bg-white/10 hover:text-white"}`}
              >
                {brand === "staffdrive" ? <StaffDriveMark className="h-5 w-5 shrink-0" /> : null}
                {brand === "staffdrive" ? "StaffDrive" : "LeadDrive"}
              </button>
            ))}
          </div>
          <a href={companyAddress(slug, at)} target="_blank" rel="noopener noreferrer" data-client-address
            className="mt-1 block break-all rounded px-2 py-1 text-sm text-white underline decoration-white/40 underline-offset-4 outline-none hover:decoration-white focus-visible:ring-2 focus-visible:ring-white/60">
            {companyAddress(slug, at).replace("https://", "")}
          </a>
          <p className="px-2 pb-2 text-sm text-white/65" data-address-note>{t(staffClient ? "address.staffClient" : personnelOnly ? "address.personnelOnly" : "address.everything")}</p>
          {personnelOnly ? null : <p className="px-2 pb-2 text-sm text-white/65" data-module-count>{t("count", { count: onCount })}</p>}
          <ul className="space-y-0.5">
            {seen.map((entry) => menuRow(entry.group, nameOf(entry.group), entry.wallId, fresh === entry.group))}
            {personnelOnly ? null : menuRow("Settings", nameOf("Settings"), "settings", false)}
          </ul>
        </aside>
      </div>
    </>
  )

  return (
    <Card id="modules" className="scroll-mt-6 p-4 sm:p-6" data-tenant-module-picker>
      <h2 className="text-xl font-semibold">{t("title")}</h2>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("hint")}</p>

      <div data-crm-tabs="" className="mb-5 mt-4 flex flex-wrap border-b">
        {([["modules", t("tabs.modules", { count: onCount })], ["ai", t("tabs.ai", { count: aiCount })]] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-crm-tab=""
            data-state={tab === id ? "active" : "inactive"}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
            className="-mb-px min-h-11 px-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "modules" ? modulesTab : (
        <TenantAiList ai={aiNow} selection={selection} moduleName={moduleName} words={words} onChange={switchAi} onModule={switchModuleOn} />
      )}

      <div role="status" aria-live="polite" className="pointer-events-none sticky bottom-4 z-10 flex justify-center">
        {notice ? (
          <div
            data-notice={notice.kind}
            className={`pointer-events-auto mt-5 flex max-w-full items-center gap-2 rounded-xl py-2 pl-4 pr-2 text-sm text-white shadow-lg ${notice.kind === "error" ? "bg-red-700" : "bg-zinc-900 ring-1 ring-white/20"}`}
          >
            <span className="leading-5">{notice.text}</span>
            {notice.undo ? (
              <button
                type="button"
                onClick={notice.undo}
                className="min-h-11 shrink-0 rounded-lg px-3 font-semibold text-orange-300 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60"
              >
                {t("undo")}
              </button>
            ) : null}
            <button type="button" aria-label={t("close")} onClick={() => setNotice(null)} className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-white/65 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/60">
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}
      </div>
    </Card>
  )
}
