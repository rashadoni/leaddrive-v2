"use client"

/**
 * The lists of the loyalty module — tiers, earning rules, promo codes, rewards — and what their forms share: one way to
 * ask the server, one look of a row (its picture, what it does in a sentence, «on», «edit», «remove»), one first look.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Pencil, Trash2, type LucideIcon } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { Button } from "@/components/ui/button"
import type { HelpSlug } from "@/content/help/registry"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Chip, IconTile, Labeled, type Tint } from "./guided"

/** What the server said to a change; the words for it are the screen's own, never the server's English. */
export type Sent = { ok: true } | { ok: false; status: number }

export function useCatalog<T extends { id: string }>(url: string, key: string) {
  const [rows, setRows] = useState<T[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(String(response.status))
      const json = (await response.json()) as Record<string, T[] | undefined>
      if (read !== reads.current) return
      setRows(json[key] ?? [])
      setFailed(false)
    } catch {
      if (read === reads.current) setFailed(true)
    }
  }, [url, key])
  useEffect(() => {
    void load()
  }, [load])

  const sending = useRef(false)
  /** One change at a time; the list is read again after it. */
  const send = useCallback(async (method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<Sent> => {
    if (sending.current) return { ok: false, status: 0 }
    sending.current = true
    setBusy(true)
    try {
      const response = await fetch(`${url}${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
      if (!response.ok) return { ok: false, status: response.status }
      await load()
      return { ok: true }
    } catch {
      return { ok: false, status: 0 }
    } finally {
      sending.current = false
      setBusy(false)
    }
  }, [url, load])
  return { rows, failed, busy, load, send }
}

export function CatalogHead({ icon, tint, title, text, help, embedded, children }: { icon: LucideIcon; tint: Tint; title: string; text: string; help: HelpSlug; embedded: boolean; children?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-4">
        <IconTile icon={icon} tint={tint} size="lg" />
        <div className="min-w-0">
          {embedded ? <h2 className="text-2xl font-bold leading-tight tracking-tight">{title}</h2> : <h1 className="text-3xl font-bold leading-tight tracking-tight">{title}</h1>}
          <p className="mt-1 max-w-prose text-[15px] leading-6 text-muted-foreground">{text}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">{!embedded && <HelpButton slug={help} variant="label" />}{children}</div>
    </header>
  )
}

export function Loading() {
  const t = useTranslations("slice2.common")
  return <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {t("loading")}</p>
}

export function Refused({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const t = useTranslations("slice2.common")
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200" data-testid="catalog-refused">
      <span className="min-w-0 flex-1">{text}</span>
      {onRetry && <Button type="button" size="sm" variant="outline" onClick={onRetry}>{t("tryAgain")}</Button>}
    </div>
  )
}

/** A list with nothing in it yet: what it is for and the one button that begins it. */
export function FirstLook({ icon, tint, title, text, children }: { icon: LucideIcon; tint: Tint; title: string; text: string; children?: React.ReactNode }) {
  return (
    <section className="flex flex-col items-start gap-5 rounded-2xl border border-border bg-card p-6 sm:flex-row sm:p-8" data-testid="catalog-first">
      <IconTile icon={icon} tint={tint} size="lg" />
      <div className="min-w-0">
        <h2 className="text-xl font-bold tracking-tight">{title}</h2>
        <p className="mt-1.5 max-w-prose text-[15px] leading-6 text-muted-foreground">{text}</p>
        {children && <div className="mt-5 flex flex-wrap gap-2">{children}</div>}
      </div>
    </section>
  )
}

/** «All · on · off», shown once there is something of each to tell apart. */
export function OnOff<T extends { isActive: boolean }>({ rows, children }: { rows: T[]; children: (shown: T[]) => React.ReactNode }) {
  const t = useTranslations("slice2.loyaltyGuide.common")
  const [show, setShow] = useState<"all" | "on" | "off">("all")
  const on = rows.filter((row) => row.isActive)
  const mixed = on.length > 0 && on.length < rows.length
  const shown = !mixed || show === "all" ? rows : show === "on" ? on : rows.filter((row) => !row.isActive)
  return (
    <>
      {mixed && (
        <div className="mb-4 flex flex-wrap gap-2" role="group">
          {(["all", "on", "off"] as const).map((key) => <Chip key={key} selected={show === key} onClick={() => setShow(key)}>{t(`show.${key}`)} <span className="tabular-nums text-muted-foreground">{key === "all" ? rows.length : key === "on" ? on.length : rows.length - on.length}</span></Chip>)}
        </div>
      )}
      <ul className="divide-y divide-border overflow-clip rounded-2xl border border-border bg-card">{children(shown)}</ul>
    </>
  )
}

export function CatalogRow({ picture, title, text, children, active, busy, onActive, onEdit, onDelete }: { picture: React.ReactNode; title: React.ReactNode; text?: React.ReactNode; children?: React.ReactNode; active: boolean; busy: boolean; onActive?: (next: boolean) => void; onEdit: () => void; onDelete: () => void }) {
  const t = useTranslations("slice2.common")
  const g = useTranslations("slice2.loyaltyGuide.common")
  return (
    <li className="@container p-4 sm:px-5" data-testid="catalog-row">
      <div className="flex flex-col gap-3.5 @[720px]:flex-row @[720px]:items-center @[720px]:gap-5">
        <div className={`flex min-w-0 flex-1 items-start gap-4 ${active ? "" : "opacity-60"}`}>
          {picture}
          <div className="min-w-0 self-center"><p className="break-words text-base font-semibold leading-snug">{title}</p>{text && <div className="mt-0.5 break-words text-sm leading-5 text-muted-foreground">{text}</div>}</div>
        </div>
        {children && <div className={active ? "" : "opacity-60"}>{children}</div>}
        <div className="flex flex-wrap items-center gap-2">
          {onActive && <label className="mr-2 inline-flex cursor-pointer items-center gap-2 text-sm"><Switch checked={active} disabled={busy} onCheckedChange={onActive} data-testid="row-active" /><span className="min-w-20">{active ? g("on") : g("off")}</span></label>}
          <Button type="button" size="sm" variant="outline" onClick={onEdit} aria-disabled={busy} data-testid="row-edit"><Pencil /> {t("edit")}</Button>
          <Button type="button" size="sm" variant="ghost" className="px-3" onClick={onDelete} aria-disabled={busy} data-testid="row-delete"><Trash2 /> {t("delete")}</Button>
        </div>
      </div>
    </li>
  )
}

/** The head of a form that stands in the list's place: where it leads back to and what is being made. */
export function FormHead({ title, back, onBack }: { title: string; back: string; onBack: () => void }) {
  return (
    <div className="mb-4">
      <Button type="button" variant="ghost" size="sm" className="-ml-3 mb-2" onClick={onBack} data-testid="form-back"><ArrowLeft /> {back}</Button>
      <h2 className="break-words text-2xl font-bold leading-tight tracking-tight sm:text-3xl">{title}</h2>
    </div>
  )
}

// ── «From — until» as days. ──
const two = (value: number) => String(value).padStart(2, "0")
export function dayOf(iso: string | null): string {
  const at = iso ? new Date(iso) : null
  return at && !Number.isNaN(at.getTime()) ? `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}` : ""
}
/** The first moment of the day, or its last; the day is the reader's own. */
export function momentOf(day: string, end: boolean): string | null {
  const at = day ? new Date(`${day}T${end ? "23:59:59" : "00:00:00"}`) : null
  return at && !Number.isNaN(at.getTime()) ? at.toISOString() : null
}
export const shownDay = (day: string) => day.split("-").reverse().join(".")
function daysOn(from: string, days: number): string {
  const at = new Date(`${from}T12:00:00`)
  at.setDate(at.getDate() + days)
  return dayOf(at.toISOString())
}

/** When it works: always, for a while from today, or between two days. */
export function DaysChoice({ from, until, onChange, problem }: { from: string; until: string; onChange: (days: { from: string; until: string }) => void; problem?: string | null }) {
  const t = useTranslations("slice2.loyaltyGuide.common.days")
  const [own, setOwn] = useState(false)
  const today = dayOf(new Date().toISOString())
  const lengths = [["week", 7], ["month", 30], ["quarter", 90]] as const
  const chosen = !from && !until && !own ? "always" : lengths.find(([, days]) => from === today && until === daysOn(today, days - 1))?.[0]
  return (
    <div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("label")}>
        <Chip selected={chosen === "always"} onClick={() => { setOwn(false); onChange({ from: "", until: "" }) }} testId="days-always">{t("always")}</Chip>
        {lengths.map(([key, days]) => <Chip key={key} selected={chosen === key} onClick={() => { setOwn(false); onChange({ from: today, until: daysOn(today, days - 1) }) }} testId={`days-${key}`}>{t(key)}</Chip>)}
        <Chip selected={!chosen} onClick={() => setOwn(true)} testId="days-own">{t("own")}</Chip>
      </div>
      {(from || until || own) && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Labeled label={t("from")}>{(props) => <Input {...props} type="date" className="h-11" value={from} onChange={(event) => onChange({ from: event.target.value, until })} data-testid="days-from" />}</Labeled>
          <Labeled label={t("until")} problem={problem}>{(props) => <Input {...props} type="date" className="h-11" value={until} onChange={(event) => onChange({ from, until: event.target.value })} data-testid="days-until" />}</Labeled>
        </div>
      )}
    </div>
  )
}
