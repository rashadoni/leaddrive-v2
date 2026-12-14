"use client"

/**
 * What every screen of the workshop shares (docs/module-plans/manufacturing.md):
 * the request with its refusal in words, time, money, pieces, the status chip.
 */
import { useCallback, useMemo } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Package } from "lucide-react"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"

export class WorkshopError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code)
    this.name = "WorkshopError"
  }
}

export async function workshopRequest<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const form = typeof FormData !== "undefined" && init?.body instanceof FormData
  let res: Response
  try {
    res = await fetch(`/api/v1/manufacturing${path}`, {
      method: init?.method ?? "GET",
      ...(init?.body === undefined ? {} : form ? { body: init.body as FormData } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
    })
  } catch {
    throw new WorkshopError("OFFLINE", 0)
  }
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.success) throw new WorkshopError(body?.code ?? (res.status === 403 ? "FORBIDDEN" : "FAILED"), res.status)
  return body.data as T
}

export function useWorkshopText() {
  const t = useTranslations("manufacturing.common")
  const te = useTranslations("manufacturing.errors")
  const locale = useLocale()
  const number = useMemo(() => {
    // Azerbaijani writes numbers as Russian does — «1 782,50»; Chrome has no `az` data of its own.
    const tag = locale === "en" ? "en-US" : "ru-RU"
    return {
      plain: new Intl.NumberFormat(tag, { maximumFractionDigits: 4 }),
      money: new Intl.NumberFormat(tag, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    }
  }, [locale])

  const time = useCallback((minutes: number) => {
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return [hours > 0 ? t("hours", { count: number.plain.format(hours) }) : "", rest > 0 || hours === 0 ? t("minutes", { count: rest }) : ""].filter(Boolean).join(" ")
  }, [number, t])
  const money = useCallback((value: number | null | undefined, currency?: string | null) => (value == null ? "—" : `${number.money.format(value)}${currency ? ` ${currency}` : ""}`), [number])
  const amount = useCallback((value: number, unit?: string | null) => `${number.plain.format(value)}${unit ? ` ${unit}` : ""}`, [number])
  const pieces = useCallback((value: number, unit?: string | null) => `${number.plain.format(value)} ${unit || t("piece")}`, [number, t])
  /** A day is the calendar's, not the clock's: read in UTC it never slips to the day before. */
  const day = useCallback((value: string | null | undefined) => (value ? formatDate(value, locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: value.length === 10 ? "UTC" : undefined }) : "—"), [locale])
  const shortDay = useCallback((value: string) => formatDate(value, locale, { day: "numeric", month: "short", timeZone: value.length === 10 ? "UTC" : undefined }), [locale])
  const problem = useCallback((error: unknown) => {
    const code = error instanceof WorkshopError ? error.code : "FAILED"
    return te.has(code as never) ? te(code as never) : te("FAILED")
  }, [te])
  return useMemo(() => ({ time, money, amount, pieces, day, shortDay, problem }), [time, money, amount, pieces, day, shortDay, problem])
}

const TINT = {
  neutral: "bg-muted text-muted-foreground",
  run: "bg-orange-100 text-orange-900 dark:bg-orange-950/50 dark:text-orange-200",
  ok: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200",
  wait: "bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200",
  bad: "bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-200",
} as const
export type ChipTint = keyof typeof TINT

export function Chip({ tint = "neutral", children, className }: { tint?: ChipTint; children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-semibold [&_svg]:size-3.5", TINT[tint], className)}>{children}</span>
}

const STATUS_TINT: Record<string, ChipTint> = { planned: "neutral", in_work: "run", ready: "ok", delivered: "ok", cancelled: "neutral" }

export function StatusChip({ status }: { status: string }) {
  const t = useTranslations("manufacturing.status")
  return <Chip tint={STATUS_TINT[status] ?? "neutral"}>{t.has(status as never) ? t(status as never) : status}</Chip>
}

export interface Drawing { url: string; image: boolean }

/** The drawing or a photo; a PDF opens by its link. */
export function DrawingPicture({ drawing, name, className }: { drawing: Drawing | null; name: string; className?: string }) {
  // A flex box, not a grid: a grid row grows to the picture's own height, and the box then cuts it top and bottom.
  return (
    <span className={cn("flex items-center justify-center overflow-hidden bg-muted/40 text-muted-foreground", className)}>
      {drawing?.image
        // A sealed file behind the session: the image optimizer cannot read it.
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={drawing.url} alt={name} className="h-full w-full object-contain" />
        : <Package className="size-7 opacity-50" aria-hidden />}
    </span>
  )
}

/** Where the order stands at a glance: one bar a stage. */
export function StageBars({ stages, className }: { stages: readonly { id: string; status: string }[]; className?: string }) {
  return (
    <span className={cn("flex gap-1", className)} aria-hidden>
      {stages.map((stage) => (
        <i key={stage.id} className={cn("h-1.5 flex-1 rounded-full", stage.status === "done" ? "bg-emerald-600" : stage.status === "running" ? "bg-orange-600" : "bg-foreground/15")} />
      ))}
    </span>
  )
}
