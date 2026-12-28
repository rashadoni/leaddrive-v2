"use client"

/** «Детали» of a task: who, how urgent, what kind, where from, about whom. Every row is changed in place. */
import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Building2, CheckCircle2, ChevronRight, ExternalLink, Handshake, Loader2, Search, Target, Ticket, User } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { useEventTypes, useTaskTypes } from "@/components/tasks/use-task-types"
import { getRelatedSearchEndpoint, parseRelatedResults, RELATED_ENTITY_VALUES } from "@/lib/tasks/related-entity-search"
import { offeredTaskTypes } from "@/lib/tasks/team-task-types"
import { cn } from "@/lib/utils"
import { Block } from "./kit"
import { isStockTaskType } from "./model"

const VALUE = "flex min-h-[46px] w-full min-w-0 items-center gap-2 rounded-lg text-left font-medium transition-colors hover:text-orange-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:hover:text-orange-300"
const CHEVRON = "ml-auto h-[17px] w-[17px] shrink-0 text-muted-foreground/70"
const LIST = "absolute right-0 z-50 max-h-60 w-full min-w-[200px] overflow-auto rounded-xl border bg-popover py-1 shadow-lg"
const OPTION = "flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"

const PRIORITY_STYLES: Record<string, { className: string }> = {
  urgent: { className: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300" },
  high: { className: "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300" },
  medium: { className: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300" },
  low: { className: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300" },
}

export const RELATED_TYPE_ROUTES: Record<string, string> = {
  deal: "/deals",
  contact: "/contacts",
  company: "/companies",
  lead: "/leads",
  ticket: "/tickets",
  // Tasks an automation makes for a purchase (src/lib/procurement/events.ts).
  purchase_order: "/procurement/orders",
  purchase_request: "/procurement/requests",
}

const RELATED_ENTITY_ICONS: Record<string, typeof User> = {
  company: Building2, contact: User, deal: Handshake, lead: Target, ticket: Ticket,
}

// ─── Inline Related-Entity Picker (task detail Info card) ────────
// Editable link to a company/contact/deal/lead/ticket. Type tabs + a
// debounced search per type (reusing TaskForm's endpoints via the shared
// related-entity-search util). Picking writes relatedType+relatedId together
// (the route validates the pair); the clear row sets both null. Self-contained
// outside-click / Escape dismissal.
function RelatedEntityCell({ relatedType, relatedId, relatedName, orgId, onSave }: {
  relatedType: string | null
  relatedId: string | null
  relatedName?: string
  orgId?: string
  onSave: (patch: { relatedType: string | null; relatedId: string | null }) => Promise<void> | void
}) {
  const tc = useTranslations("common")
  const t = useTranslations("tasks")
  const [open, setOpen] = useState(false)
  const [typeSel, setTypeSel] = useState<string>(relatedType || "contact")
  const [search, setSearch] = useState("")
  const [results, setResults] = useState<{ id: string; name: string }[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey) }
  }, [open])

  useEffect(() => {
    if (open) { setTypeSel(relatedType || "contact"); setSearch(""); setResults([]); setTimeout(() => inputRef.current?.focus(), 50) }
  }, [open, relatedType])

  useEffect(() => {
    if (!open || !typeSel || search.length < 1) { setResults([]); return }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      setLoading(true)
      try {
        const res = await fetch(getRelatedSearchEndpoint(typeSel, search), {
          headers: orgId ? { "x-organization-id": orgId } : {} as Record<string, string>,
        })
        const json = await res.json()
        if (json.success) setResults(parseRelatedResults(typeSel, json.data))
      } catch { /* keep last results */ } finally { setLoading(false) }
    }, 300)
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [search, typeSel, open, orgId])

  const commit = async (patch: { relatedType: string | null; relatedId: string | null }) => {
    setOpen(false)
    setSaving(true)
    try { await onSave(patch) } catch { /* parent logs */ } finally { setSaving(false) }
  }

  const CurIcon = relatedType ? RELATED_ENTITY_ICONS[relatedType] : null

  return (
    <div ref={ref} className="relative min-w-0 flex-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={saving}
        className={VALUE}
      >
        {relatedType && relatedId ? (
          relatedName ? (
            <>
              {CurIcon && <CurIcon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />}
              <span className="sr-only">{tc(relatedType)}</span><span className="line-clamp-2 min-w-0 py-1 [overflow-wrap:anywhere]">{relatedName}</span>
            </>
          ) : (
            <span className="truncate text-muted-foreground" title={relatedId}>{tc(relatedType)} — {t("relatedNotFound")}</span>
          )
        ) : (
          <span className="text-muted-foreground">{t("card.pickLink")}</span>
        )}
        {saving ? <Loader2 className="ml-auto h-4 w-4 shrink-0 animate-spin" /> : <ChevronRight className={CHEVRON} aria-hidden />}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 w-full min-w-[240px] rounded-md border border-border bg-popover shadow-lg">
          <div className="flex items-center gap-1 border-b border-border p-1.5">
            {RELATED_ENTITY_VALUES.map((v) => {
              const Icon = RELATED_ENTITY_ICONS[v]
              return (
                <button
                  key={v}
                  type="button"
                  title={tc(v)}
                  onClick={() => { setTypeSel(v); setSearch(""); setResults([]); inputRef.current?.focus() }}
                  className={cn(
                    "flex flex-1 items-center justify-center rounded p-1.5 transition-colors",
                    typeSel === v ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  <Icon className="h-4 w-4" />
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={inputRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`${tc(typeSel)}…`}
              className="w-full bg-transparent text-xs focus:outline-none placeholder:text-muted-foreground/60"
            />
          </div>
          <div className="max-h-48 overflow-auto py-1">
            {relatedId && (
              <button
                type="button"
                onClick={() => commit({ relatedType: null, relatedId: null })}
                className="w-full px-3 py-1.5 text-left text-xs italic text-muted-foreground transition-colors hover:bg-muted"
              >
                {t("inlineClearSelect")}
              </button>
            )}
            {loading && (
              <div className="px-3 py-2 text-center text-xs text-muted-foreground">
                <Loader2 className="inline h-3 w-3 animate-spin" />
              </div>
            )}
            {!loading && search.length >= 1 && results.length === 0 && (
              <div className="px-3 py-2 text-center text-xs text-muted-foreground">{tc("noResults")}</div>
            )}
            {!loading && search.length < 1 && (
              <div className="px-3 py-2 text-center text-xs text-muted-foreground/70">{tc("search")}</div>
            )}
            {results.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => commit({ relatedType: typeSel, relatedId: r.id })}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-muted",
                  r.id === relatedId && "bg-primary/5 font-medium",
                )}
              >
                <span className="flex-1 truncate">{r.name}</span>
                {r.id === relatedId && <CheckCircle2 className="ml-auto h-3 w-3 shrink-0 text-primary" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Searchable user dropdown shared by the assignee (single-select) and
 * collaborators (multi-select) pickers in the task detail sidebar. Owns the
 * sticky search header, the case-insensitive name filter, the scroll area and
 * the empty-state. The caller supplies the candidate `users` (already narrowed
 * — e.g. collaborators excludes the current assignee), how to render each row
 * (`renderItem`, which must set its own `key`), and an optional always-visible
 * `prefix` row that sits above the filtered list and is NOT filtered (the
 * assignee "Unassigned" reset). Rendered only while its picker is open, so the
 * query resets on close (unmount) and the input self-focuses on mount. Lives
 * inside the Info-card's outside-click container, so typing never dismisses it.
 */
function SearchableUserList({ users, renderItem, prefix }: {
  users: { id: string; name: string }[]
  renderItem: (user: { id: string; name: string }) => ReactNode
  prefix?: ReactNode
}) {
  const tc = useTranslations("common")
  const [search, setSearch] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const id = setTimeout(() => inputRef.current?.focus(), 0)
    return () => clearTimeout(id)
  }, [])
  const q = search.trim().toLowerCase()
  const filtered = q ? users.filter(u => u.name.toLowerCase().includes(q)) : users
  return (
    <div className="absolute right-0 z-50 w-full min-w-[240px] overflow-hidden rounded-md border border-border bg-popover shadow-lg">
      {/* Sticky search header above a separate scroll area so the filter never
          scrolls out of view (matters most for the multi-select, which stays
          open while toggling). */}
      <div className="border-b border-border p-1.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={inputRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tc("searchUsers")}
            className="w-full rounded border border-input bg-background py-1.5 pl-7 pr-2 text-sm outline-none transition-colors focus:border-primary"
          />
        </div>
      </div>
      <div className="max-h-48 overflow-auto">
        {prefix}
        {filtered.map(renderItem)}
        {q && filtered.length === 0 && (
          <div className="px-3 py-2 text-sm text-muted-foreground">{tc("noResults")}</div>
        )}
      </div>
    </div>
  )
}

type Person = { id: string; name: string }
type Opened = "assignee" | "helpers" | "priority" | "kind" | "source" | null

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex items-center gap-3 border-t first:border-t-0"><span className="w-24 shrink-0 text-sm text-muted-foreground">{label}</span><div className="relative min-w-0 flex-1">{children}</div></div>
}
const Letter = ({ name }: { name: string }) => <span aria-hidden className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-orange-800 dark:text-orange-300">{name.charAt(0).toUpperCase() || "?"}</span>
const Dot = ({ color }: { color?: string }) => <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color || "#9CA3AF" }} />

export interface DetailsTask {
  assignedTo: string | null
  assignee?: { id: string; name: string } | null
  collaborators?: { user: Person }[]
  priority: string
  type?: string | null
  eventType?: string | null
  divisionId?: string | null
  relatedType: string | null
  relatedId: string | null
  relatedName?: string | null
  project?: { id: string; name: string; color?: string | null } | null
}

export function TaskDetails({ task, users, orgId, onPatch }: { task: DetailsTask; users: Person[]; orgId?: string; onPatch: (patch: Record<string, unknown>) => Promise<void> }) {
  const t = useTranslations("tasks")
  const tc = useTranslations("common")
  const [opened, setOpened] = useState<Opened>(null)
  const [saving, setSaving] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // The board's team offers its own types (lib/tasks/team-task-types.ts); the map still names every type.
  const { types, typeMap, team } = useTaskTypes(true, task.divisionId ?? null)
  const { types: sources, typeMap: sourceMap } = useEventTypes(true)

  // The list of helpers stays open while people are ticked, so a press outside is what closes it.
  useEffect(() => {
    if (!opened) return
    const away = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpened(null) }
    const esc = (event: KeyboardEvent) => { if (event.key === "Escape") setOpened(null) }
    document.addEventListener("mousedown", away)
    document.addEventListener("keydown", esc)
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc) }
  }, [opened])

  const pick = (patch: Record<string, unknown>) => { setOpened(null); void onPatch(patch) }
  const opener = (id: Exclude<Opened, null>, children: ReactNode, disabled = false) => (
    <button type="button" data-testid={`task-${id}`} aria-expanded={opened === id} disabled={disabled} onClick={() => setOpened(opened === id ? null : id)} className={VALUE}>{children}<ChevronRight className={cn(CHEVRON, "transition-transform", opened === id && "rotate-90")} aria-hidden /></button>
  )
  const priorities: Record<string, string> = { urgent: t("priorityUrgent"), high: t("priorityHigh"), medium: t("priorityMedium"), low: t("priorityLow") }
  const kindName = (name: string, displayName: string) => isStockTaskType(name, displayName) ? t("card.kindTask") : displayName
  const helpers = task.collaborators ?? []
  const quiet = (text: string) => <span className="text-muted-foreground">{text}</span>

  return (
    <Block title={t("card.details")} testId="task-details">
      <div ref={box} className="-my-1">
        <Row label={t("card.answers")}>
          {opener("assignee", task.assignee ? <><Letter name={task.assignee.name ?? ""} /><span className="min-w-0 [overflow-wrap:anywhere]">{task.assignee.name}</span></> : quiet(t("card.nobody")))}
          {opened === "assignee" && (
            <SearchableUserList
              users={users}
              prefix={<button type="button" onClick={() => pick({ assignedTo: "" })} className={cn(OPTION, "text-muted-foreground")}>{t("card.nobody")}</button>}
              renderItem={(user) => <button key={user.id} type="button" onClick={() => pick({ assignedTo: user.id, ...(helpers.some((one) => one.user.id === user.id) ? { collaboratorIds: helpers.map((one) => one.user.id).filter((id) => id !== user.id) } : {}) })} className={cn(OPTION, task.assignedTo === user.id && "bg-primary/5 font-semibold")}><Letter name={user.name} />{user.name}</button>}
            />
          )}
        </Row>
        <Row label={t("card.helpers")}>
          {opener("helpers", <>{helpers.length === 0 ? quiet(t("card.addHelper")) : <span className="flex min-w-0 flex-wrap gap-1.5 py-1.5">{helpers.map(({ user }) => <span key={user.id} className="inline-flex max-w-full items-center rounded-full bg-muted px-2.5 py-0.5 text-sm"><span className="truncate">{user.name}</span></span>)}</span>}{saving && <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />}</>, saving)}
          {opened === "helpers" && (
            <SearchableUserList
              // A person cannot both answer for the task and help with it.
              users={users.filter((user) => user.id !== task.assignedTo)}
              renderItem={(user) => {
                const on = helpers.some((one) => one.user.id === user.id)
                return (
                  <button key={user.id} type="button" disabled={saving} aria-pressed={on} className={cn(OPTION, "disabled:opacity-50")} onClick={async () => {
                    const ids = helpers.map((one) => one.user.id)
                    setSaving(true)
                    try { await onPatch({ collaboratorIds: on ? ids.filter((id) => id !== user.id) : [...ids, user.id] }) } finally { setSaving(false) }
                  }}>
                    <span className={cn("grid h-4 w-4 shrink-0 place-items-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/50")}>{on && <CheckCircle2 className="h-3 w-3" aria-hidden />}</span><span className="truncate">{user.name}</span>
                  </button>
                )
              }}
            />
          )}
        </Row>
        <Row label={t("colPriority")}>
          {opener("priority", <Badge className={PRIORITY_STYLES[task.priority]?.className}>{priorities[task.priority] || task.priority}</Badge>)}
          {opened === "priority" && <div className={LIST}>{(["urgent", "high", "medium", "low"] as const).map((one) => <button key={one} type="button" onClick={() => pick({ priority: one })} className={cn(OPTION, task.priority === one && "bg-primary/5")}><Badge className={PRIORITY_STYLES[one].className}>{priorities[one]}</Badge></button>)}</div>}
        </Row>
        <Row label={t("card.kind")}>
          {opener("kind", task.type ? <><Dot color={typeMap.get(task.type)?.color} /><span className="min-w-0 [overflow-wrap:anywhere]">{kindName(task.type, typeMap.get(task.type)?.displayName ?? task.type)}</span></> : quiet(t("card.none")))}
          {opened === "kind" && <div className={LIST}>{offeredTaskTypes(types, team?.taskTypes, task.type).map((one) => <button key={one.id} type="button" onClick={() => pick({ type: one.name })} className={cn(OPTION, task.type === one.name && "bg-primary/5 font-semibold")}><Dot color={one.color} />{kindName(one.name, one.displayName)}</button>)}</div>}
        </Row>
        <Row label={t("card.source")}>
          {opener("source", task.eventType ? <><Dot color={sourceMap.get(task.eventType)?.color} /><span className="min-w-0 [overflow-wrap:anywhere]">{sourceMap.get(task.eventType)?.displayName ?? task.eventType}</span></> : quiet(t("card.none")))}
          {opened === "source" && <div className={LIST}><button type="button" onClick={() => pick({ eventType: null })} className={cn(OPTION, "text-muted-foreground")}>{t("card.none")}</button>{sources.map((one) => <button key={one.id} type="button" onClick={() => pick({ eventType: one.name })} className={cn(OPTION, task.eventType === one.name && "bg-primary/5 font-semibold")}><Dot color={one.color} />{one.displayName}</button>)}</div>}
        </Row>
        <Row label={t("card.about")}>
          <div className="flex items-center gap-1">
            <RelatedEntityCell relatedType={task.relatedType} relatedId={task.relatedId} relatedName={task.relatedName ?? undefined} orgId={orgId} onSave={onPatch} />
            {task.relatedType && task.relatedId && task.relatedName && RELATED_TYPE_ROUTES[task.relatedType] && <Link href={`${RELATED_TYPE_ROUTES[task.relatedType]}/${task.relatedId}`} aria-label={`${t("card.openLink")}: ${task.relatedName}`} className="grid h-11 w-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:text-orange-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:text-orange-300"><ExternalLink className="h-4 w-4" aria-hidden /></Link>}
          </div>
        </Row>
        {task.project && <Row label={tc("project")}><Link href={`/projects/${task.project.id}`} className={VALUE}><Dot color={task.project.color ?? undefined} /><span className="min-w-0 [overflow-wrap:anywhere]">{task.project.name}</span><ChevronRight className={CHEVRON} aria-hidden /></Link></Row>}
      </div>
    </Block>
  )
}
