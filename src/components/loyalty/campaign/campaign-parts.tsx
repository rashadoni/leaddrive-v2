"use client"

/** Receipt campaigns, the staff's screens: what they share — asking the server, dates, states. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import type { LucideIcon } from "lucide-react"
import { IconTile, type Tint } from "@/components/loyalty/guided/guided"

export type Asked<T> = { ok: true; data: T } | { ok: false; code: string; body: Record<string, unknown> }

export async function ask<T>(url: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<Asked<T>> {
  try {
    const response = await fetch(`/api/v1/loyalty-campaigns${url}`, {
      cache: "no-store",
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    })
    const json = (await response.json().catch(() => null)) as { success?: boolean; data?: T; code?: string } | null
    return response.ok && json?.success ? { ok: true, data: json.data as T } : { ok: false, code: json?.code ?? "FAILED", body: (json ?? {}) as Record<string, unknown> }
  } catch {
    return { ok: false, code: "FAILED", body: {} }
  }
}

export const dayText = (day: string) => day.split("-").reverse().join(".")
export const momentText = (iso: string) => new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })

/** Copies a link and remembers whether it went. */
export function useCopy(text: string | null) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text ?? "")
      setCopied("yes")
    } catch {
      setCopied("no")
    }
  }
  return { copied, copy: () => void copy() }
}

export type Tone = "good" | "wait" | "bad" | "calm"
const TONES: Record<Tone, string> = {
  good: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200",
  wait: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
  bad: "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200",
  calm: "border-border bg-muted text-muted-foreground",
}

export function Mark({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>
}

export function Notice({ tone, children, testId }: { tone: Tone; children: React.ReactNode; testId?: string }) {
  return <div role={tone === "bad" ? "alert" : "status"} data-testid={testId} className={`rounded-xl border px-4 py-3 text-sm leading-6 ${TONES[tone]}`}>{children}</div>
}

export function CampaignMark({ status, phase }: { status: string; phase: string | null }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  if (status === "draft") return <Mark tone="calm">{t("status.draft")}</Mark>
  if (phase === "open") return <Mark tone="good">{t("status.open")}</Mark>
  if (phase === "over") return <Mark tone="calm">{t("status.over")}</Mark>
  return <Mark tone="wait">{phase === "paused" ? t("status.paused") : t("status.soon")}</Mark>
}

export function Block({ title, hint, icon, tint = "stone", action, children, testId, className = "" }: { title: string; hint?: string; icon?: LucideIcon; tint?: Tint; action?: React.ReactNode; children: React.ReactNode; testId?: string; className?: string }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-6 ${className}`} data-testid={testId}>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3.5">
          {icon && <IconTile icon={icon} tint={tint} />}
          <div className="min-w-0 self-center">
            <h2 className="text-lg font-semibold leading-snug">{title}</h2>
            {hint && <p className="mt-0.5 max-w-prose text-sm leading-5 text-muted-foreground">{hint}</p>}
          </div>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}
