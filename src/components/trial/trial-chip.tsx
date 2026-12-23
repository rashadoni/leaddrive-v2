"use client"

import Link from "next/link"
import { useEffect, useState, useSyncExternalStore } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Hourglass } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TRIAL_DAYS, TRIAL_WARN_DAYS, trialDaysLeft } from "@/lib/trial/trial"

const DAY_KEY = "ld-trial-later"
const LATER_EVENT = "ld-trial-later"

/** The day «Sonra» was pressed on, as this browser remembers it. */
function readLater(): string | null {
  try { return window.localStorage.getItem(DAY_KEY) } catch { return null }
}

function watchLater(changed: () => void): () => void {
  window.addEventListener(LATER_EVENT, changed)
  window.addEventListener("storage", changed)
  return () => {
    window.removeEventListener(LATER_EVENT, changed)
    window.removeEventListener("storage", changed)
  }
}

/** The days a trial has left, read off the session; null for a company that is on no trial. */
function useTrialDays(): number | null {
  const { data: session } = useSession()
  const endsAt = session?.user?.trialEndsAt ?? null
  // The clock is read after hydration: the server's first frame has no «now» of the browser's.
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    if (!endsAt) return
    const read = () => setNow(Date.now())
    read()
    const timer = window.setInterval(read, 10 * 60_000)
    return () => window.clearInterval(timer)
  }, [endsAt])
  return endsAt && now !== null ? trialDaysLeft(endsAt, now) : null
}

/**
 * The header's «Sınaq · N gün qalıb» for a company on a trial it registered for itself
 * (src/lib/trial). It counts and closes nothing; it opens the page where a plan is chosen.
 */
export function TrialChip() {
  const t = useTranslations("trial.chip")
  const days = useTrialDays()
  if (days === null) return null
  const warn = days <= TRIAL_WARN_DAYS
  const share = Math.min(100, Math.max(4, Math.round(((TRIAL_DAYS - days) / TRIAL_DAYS) * 100)))
  return (
    <Link
      href="/trial"
      data-testid="trial-chip"
      data-warn={warn ? "true" : undefined}
      title={t("title")}
      className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors ${
        warn
          ? "border-amber-400/70 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:bg-amber-400/10 dark:text-amber-200"
          : "border-input bg-card text-foreground hover:bg-muted"
      }`}
    >
      <Hourglass className="h-4 w-4 shrink-0 text-amber-500" aria-hidden />
      <span className="whitespace-nowrap">
        <span className="hidden md:inline">{t("label", { count: days })}</span>
        <span className="md:hidden">{t("short", { count: days })}</span>
      </span>
      <span className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-foreground/10 lg:block" aria-hidden>
        <span className="block h-full rounded-full bg-amber-500" style={{ width: `${share}%` }} />
      </span>
    </Link>
  )
}

/**
 * From three days before the end: one line over every page — what is left and that choosing a plan
 * changes nothing. «Sonra» puts it away until tomorrow, in this browser.
 */
export function TrialStrip() {
  const t = useTranslations("trial.strip")
  const days = useTrialDays()
  const later = useSyncExternalStore(watchLater, readLater, () => null)
  if (days === null || days > TRIAL_WARN_DAYS) return null
  const today = new Date().toISOString().slice(0, 10)
  if (later === today) return null
  return (
    <div
      role="status"
      data-testid="trial-strip"
      className="relative z-[3] flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-amber-300/70 bg-amber-50 px-4 py-2 text-sm text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
    >
      <span>
        <b className="font-semibold">{t("title", { count: days })}</b>{" "}
        <span className="opacity-80">{t("text")}</span>
      </span>
      <span className="flex items-center gap-2">
        <Button asChild size="sm"><Link href="/trial" data-testid="trial-strip-choose">{t("choose")}</Link></Button>
        <Button
          size="sm"
          variant="ghost"
          data-testid="trial-strip-later"
          onClick={() => {
            try { window.localStorage.setItem(DAY_KEY, today) } catch { /* nothing to remember it in */ }
            window.dispatchEvent(new Event(LATER_EVENT))
          }}
        >
          {t("later")}
        </Button>
      </span>
    </div>
  )
}
