"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, EyeOff, History } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

/**
 * «AI müştərini xatırlayır» — the organization's one switch for what the inbox AI reads of a
 * conversation (lib/inbox/ai-memory; owner 2026-12-22, plan docs/module-plans/ai-agent-sales-gaps.md).
 *
 * It stands on «AI agent» above «Bütün kanallar üçün qaydalar», open, because it changes the AI of
 * every channel at once. The switch saves at the press and says so beside itself; a refusal puts it
 * back and says who may change it. The small thread under it is not a promise of what the AI will
 * answer — it shows which lines of a conversation the AI is given with the switch on and off, which is
 * exactly what the switch decides.
 *
 * Not drawn at all for somebody the setting does not answer to (GET under `settings` read).
 */

const URL = "/api/v1/settings/inbox-ai-memory"

type Saved = "idle" | "saving" | "saved" | "failed"

export function AiMemoryCard() {
  const t = useTranslations("aiTraining")
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [state, setState] = useState<Saved>("idle")

  useEffect(() => {
    let alive = true
    fetch(URL)
      .then(async (res) => (res.ok ? ((await res.json()) as { data?: { enabled?: boolean } }) : null))
      .then((body) => {
        if (!alive) return
        if (!body?.data) setUnavailable(true)
        else setEnabled(body.data.enabled === true)
      })
      .catch(() => { if (alive) setUnavailable(true) })
    return () => { alive = false }
  }, [])

  if (unavailable) return null

  const change = async (next: boolean) => {
    if (enabled === null || state === "saving") return
    const before = enabled
    setEnabled(next)
    setState("saving")
    const res = await fetch(URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    }).catch(() => null)
    if (res?.ok) {
      setState("saved")
    } else {
      setEnabled(before)
      setState("failed")
    }
  }

  const on = enabled === true
  /** The sample thread: a week ago the customer asked and a person answered; today the customer is back. */
  const lines: { who: "customer" | "employee"; when: string; text: string; seenWhenOff: boolean }[] = [
    { who: "customer", when: t("memoryExWeekAgo"), text: t("memoryExAsked"), seenWhenOff: false },
    { who: "employee", when: t("memoryExWeekAgo"), text: t("memoryExAnswered"), seenWhenOff: false },
    { who: "customer", when: t("memoryExToday"), text: t("memoryExBack"), seenWhenOff: true },
  ]

  return (
    <section className="@container rounded-2xl border bg-card p-5 shadow-sm" data-testid="ai-memory-card" aria-busy={enabled === null}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300">
            <History className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
              {t("memoryTitle")}
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{t("wordsShared")}</span>
            </h2>
            <p className="text-sm text-muted-foreground">{t("memoryText")}</p>
          </div>
        </div>
        {enabled === null ? (
          <div className="h-6 w-32 animate-pulse rounded bg-muted" />
        ) : (
          <div className="flex shrink-0 flex-col items-end gap-1">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
              <Switch
                id="ai-memory-switch"
                checked={on}
                disabled={state === "saving"}
                onCheckedChange={(next) => void change(next)}
                aria-label={t("memoryTitle")}
              />
              <span data-testid="ai-memory-state">{on ? t("memoryOn") : t("memoryOff")}</span>
            </label>
            <span role="status" data-testid="ai-memory-saved" className={cn(
              "min-h-4 text-xs",
              state === "saved" && "text-emerald-700 dark:text-emerald-400",
              state === "failed" && "text-red-700 dark:text-red-400",
              (state === "idle" || state === "saving") && "text-transparent",
            )}>
              {state === "failed" ? t("memoryFailed") : state === "saved" ? t("memorySaved") : "·"}
            </span>
          </div>
        )}
      </div>

      {enabled !== null && (
        <div className="mt-4 grid grid-cols-1 gap-4 @2xl:grid-cols-2">
          <div className="min-w-0 space-y-3">
            <p data-testid="ai-memory-now" className={cn(
              "rounded-lg px-3 py-2 text-sm font-medium",
              on ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300" : "bg-muted text-muted-foreground",
            )}>
              {on ? t("memoryNowOn") : t("memoryNowOff")}
            </p>
            <div>
              <h3 className="text-sm font-semibold">{t("memoryFactsTitle")}</h3>
              <ul className="mt-1.5 space-y-1.5 text-sm">
                {(["memoryFact1", "memoryFact2", "memoryFact3"] as const).map((key) => (
                  <li key={key} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
                    <span className="min-w-0">{t(key)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-muted-foreground">{t("memoryCost")}</p>
          </div>

          <div className="min-w-0 rounded-xl border bg-muted/30 p-3" data-testid="ai-memory-example">
            <h3 className="text-sm font-semibold">{t("memoryExTitle")}</h3>
            <ol className="mt-2 space-y-2">
              {lines.map((line, index) => {
                const seen = on || line.seenWhenOff
                return (
                  <li key={index} data-seen={seen ? "yes" : "no"} className={cn("flex flex-col gap-0.5", line.who === "employee" ? "items-end" : "items-start")}>
                    <span className="text-[11px] text-muted-foreground">
                      {line.who === "employee" ? t("memoryExEmployee") : t("memoryExCustomer")} · {line.when}
                    </span>
                    <span className={cn(
                      "max-w-[92%] rounded-2xl border px-3 py-1.5 text-sm [overflow-wrap:anywhere]",
                      line.who === "employee" ? "border-orange-200 bg-orange-50 dark:border-orange-900 dark:bg-orange-950/30" : "bg-background",
                      !seen && "border-dashed opacity-45",
                    )}>
                      {line.text}
                    </span>
                    {!seen && (
                      <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                        <EyeOff className="h-3 w-3" />{t("memoryExNotSeen")}
                      </span>
                    )}
                  </li>
                )
              })}
            </ol>
            <p className="mt-3 border-t pt-2 text-xs font-medium" data-testid="ai-memory-example-sum">
              {on ? t("memoryExSumOn") : t("memoryExSumOff")}
            </p>
          </div>
        </div>
      )}
    </section>
  )
}
