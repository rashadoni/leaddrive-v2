"use client"

/**
 * The top of a record's card, the same on every card (owner 2026-12-15, mock-up «Заметные действия в карточке
 * сделки» — «Да, делай»): eight equal grey buttons gave the eye nothing to stop on, and the quote lived in a closed
 * section. Now:
 *
 * - `NextStepAction` — the one filled button, «Növbəti addım», saying what the record waits for and why;
 * - `ActionTile` — the few frequent actions as big tiles, each saying in a line what it is;
 * - `MoreActions` — the rare ones («Daha çox»: a note, copy, delete), each with a line of what it does; editing stands by the title (record-title.tsx);
 * - `RecordDocTiles` — the record's documents as tiles with their number, opened in place, made by «+».
 *
 * A new card puts these four in the same order (`RecordActionBar` holds the first three in one row).
 */
import { forwardRef, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ChevronDown, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import type { NewFeature } from "@/lib/new-features"
import { useNewMark } from "./use-new-mark"

export type TileTint = "orange" | "green" | "violet" | "blue" | "slate"

const TINTS: Record<TileTint, string> = {
  orange: "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
  green: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  violet: "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
  blue: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  slate: "bg-muted text-foreground",
}

/** «Yeni» on a new thing, until it is pressed or two weeks pass. */
export function NewMark({ className }: { className?: string }) {
  const t = useTranslations("recordActions")
  return (
    <span data-testid="new-mark" className={cn("pointer-events-none rounded-md bg-orange-600 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white", className)}>
      {t("newMark")}
    </span>
  )
}

/** The row the next step, the tiles and «Daha çox» stand in. */
export function RecordActionBar({ children, className, tourId }: { children: ReactNode; className?: string; tourId?: string }) {
  return (
    <section data-tour-id={tourId} data-testid="record-actions" className={cn("flex flex-wrap items-stretch gap-3 rounded-2xl border bg-card p-3 sm:p-4", className)}>
      {children}
    </section>
  )
}

/** The one filled button: what the record waits for now, and a line of why. */
export function NextStepAction({ label, why, icon, onClick, href, hint, testId = "next-step-action" }: {
  label: string
  why?: string
  icon?: ReactNode
  onClick?: () => void
  href?: string
  hint?: string
  testId?: string
}) {
  const t = useTranslations("recordActions")
  const inner = <>{icon}<span className="truncate">{label}</span></>
  return (
    <div className="flex min-w-0 basis-full flex-col gap-1.5 sm:flex-[1_1_280px] sm:border-r sm:pr-4">
      <span className="text-[13px] font-semibold text-orange-700 dark:text-orange-300">{t("nextStep")}</span>
      <Hint text={hint}>
        {href ? (
          <Button asChild size="lg" className="h-12 w-full gap-2 text-base [&_svg]:size-5" data-testid={testId}>
            <Link href={href}>{inner}</Link>
          </Button>
        ) : (
          <Button size="lg" className="h-12 w-full gap-2 text-base [&_svg]:size-5" data-testid={testId} onClick={onClick}>{inner}</Button>
        )}
      </Hint>
      {why && <span className="text-[13px] leading-snug text-muted-foreground">{why}</span>}
    </div>
  )
}

export interface ActionTileProps {
  icon: ReactNode
  title: string
  sub: string
  tint?: TileTint
  onClick?: () => void
  /** A number next to the name: something new (orange) or how many there are (quiet). */
  badge?: { value: number; tone: "new" | "count"; label?: string; testId?: string }
  active?: boolean
  feature?: NewFeature
  hint?: string
  testId?: string
  ariaExpanded?: boolean
  className?: string
}

/** A frequent action as a tile: a coloured sign, the name, and a line of what it is. */
export const ActionTile = forwardRef<HTMLButtonElement, ActionTileProps>(function ActionTile(
  { icon, title, sub, tint = "slate", onClick, badge, active, feature, hint, testId, ariaExpanded, className },
  ref,
) {
  const mark = useNewMark(feature)
  const tile = (
    <button
      ref={ref}
      type="button"
      data-testid={testId}
      aria-expanded={ariaExpanded}
      onClick={() => { mark.seen(); onClick?.() }}
      className={cn(
        "relative flex min-h-16 min-w-0 flex-[1_1_calc(50%-6px)] items-start gap-2.5 rounded-xl border bg-card px-3 py-3 text-left transition-colors hover:border-foreground/30 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-[0_1_210px]",
        active && "border-orange-500 ring-1 ring-inset ring-orange-500",
        className,
      )}
    >
      <span aria-hidden className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg sm:h-10 sm:w-10 [&_svg]:h-5 [&_svg]:w-5", TINTS[tint])}>{icon}</span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-1.5 text-[15px] font-semibold leading-tight text-foreground">
          <span className="min-w-0">{title}</span>
          {badge && badge.value > 0 && (
            <span
              data-testid={badge.testId}
              aria-label={badge.label}
              className={cn(
                "inline-grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1.5 text-xs font-bold",
                badge.tone === "new" ? "bg-orange-600 text-white" : "bg-muted text-muted-foreground",
              )}
            >
              {badge.value > 99 ? "99+" : badge.value}
            </span>
          )}
        </span>
        {sub && <span className="text-[13px] leading-snug text-muted-foreground">{sub}</span>}
      </span>
      {mark.isNew && <NewMark className="absolute -top-2 right-3" />}
    </button>
  )
  return hint ? <Hint text={hint}>{tile}</Hint> : tile
})

export interface MoreItem {
  id: string
  label: string
  sub: string
  icon: ReactNode
  onClick: () => void
  danger?: boolean
  testId?: string
}

/** «Daha çox»: the rare actions, each with a line of what it does. Closes on a choice, a click outside or Esc. */
export function MoreActions({ items, testId = "record-more", className, triggerClassName }: { items: MoreItem[]; testId?: string; className?: string; triggerClassName?: string }) {
  const t = useTranslations("recordActions")
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false) }
    const esc = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus() } }
    document.addEventListener("mousedown", away)
    document.addEventListener("keydown", esc)
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc) }
  }, [open])
  if (items.length === 0) return null
  return (
    <div ref={box} className={cn("relative flex flex-[1_1_calc(50%-6px)] sm:flex-none", className)}>
      <button
        ref={trigger}
        type="button"
        data-testid={testId}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
        className={cn("flex min-h-16 w-full items-center justify-center gap-1.5 rounded-xl border bg-card px-4 text-[15px] font-semibold transition-colors hover:border-foreground/30 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", triggerClassName)}
      >
        {t("more")} <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div role="menu" data-testid="record-more-menu" className="absolute right-0 top-[calc(100%+8px)] z-30 flex w-72 max-w-[calc(100vw-2rem)] flex-col rounded-xl border bg-popover p-1.5 shadow-lg">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              data-testid={item.testId}
              onClick={() => { setOpen(false); item.onClick() }}
              className="flex items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
            >
              <span aria-hidden className={cn("mt-0.5 [&_svg]:h-4 [&_svg]:w-4", item.danger ? "text-red-600" : "text-muted-foreground")}>{item.icon}</span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className={cn("text-[15px] font-semibold leading-tight", item.danger && "text-red-600")}>{item.label}</span>
                <span className="text-[13px] leading-snug text-muted-foreground">{item.sub}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export interface DocTile {
  id: string
  label: string
  /** How many; `null` — not known yet. */
  count: number | null
  /** One line under the number: the newest one's state, what is owed, or «none yet». */
  status: string
  tone?: "plain" | "warn" | "good"
  onOpen: () => void
  create?: { label: string; onClick?: () => void; href?: string; testId?: string }
  hint?: string
}

const TONES = { plain: "text-muted-foreground", warn: "text-orange-700 dark:text-orange-300", good: "text-emerald-700 dark:text-emerald-300" }

/** The record's documents, each a tile with its number: pressed, its list opens on the page; «+» makes one. */
export function RecordDocTiles({ title, tiles, feature, testId = "record-docs" }: { title: string; tiles: DocTile[]; feature?: NewFeature; testId?: string }) {
  const t = useTranslations("recordActions")
  const mark = useNewMark(feature)
  if (tiles.length === 0) return null
  return (
    <section data-testid={testId} className="rounded-2xl border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">{title}{mark.isNew && <NewMark />}</h2>
        <span className="text-[13px] text-muted-foreground">{t("docsHint")}</span>
      </div>
      <div className={cn("mt-3 grid grid-cols-2 gap-3", tiles.length >= 4 ? "lg:grid-cols-4" : tiles.length === 3 ? "lg:grid-cols-3" : "")}>
        {tiles.map((tile) => {
          const open = (
            <button
              type="button"
              data-testid={`doc-tile-${tile.id}`}
              onClick={() => { mark.seen(); tile.onOpen() }}
              className="flex flex-1 flex-col gap-1 rounded-t-xl p-3 text-left transition-colors last:rounded-b-xl hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="text-sm font-medium text-muted-foreground">{tile.label}</span>
              <span className="text-2xl font-bold leading-none tabular-nums">{tile.count ?? "—"}</span>
              <span className={cn("text-[13px] leading-snug", TONES[tile.tone ?? "plain"])}>{tile.status}</span>
            </button>
          )
          const create = tile.create
          const createInner = <><Plus className="h-4 w-4" />{create?.label}</>
          const createClass = "flex items-center gap-1.5 rounded-b-xl border-t px-3 py-2.5 text-left text-[13px] font-semibold text-orange-700 transition-colors hover:bg-orange-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:text-orange-300 dark:hover:bg-orange-500/10"
          return (
            <div key={tile.id} className="flex min-w-0 flex-col rounded-xl border">
              {tile.hint ? <Hint text={tile.hint}>{open}</Hint> : open}
              {create && (create.href
                ? <Link href={create.href} data-testid={create.testId} onClick={() => mark.seen()} className={createClass}>{createInner}</Link>
                : <button type="button" data-testid={create.testId} onClick={() => { mark.seen(); create.onClick?.() }} className={createClass}>{createInner}</button>)}
            </div>
          )
        })}
      </div>
    </section>
  )
}
