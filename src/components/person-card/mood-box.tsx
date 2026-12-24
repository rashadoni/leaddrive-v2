"use client"

/** How things stand with the customer: a number, a word, and the reasons that make it — each goes when it is dealt with. */
import { useTranslations } from "next-intl"
import { Check, X } from "lucide-react"
import type { Mood } from "@/lib/person-card/model"
import { cn } from "@/lib/utils"
import { Ask, Ring } from "./kit"

const COLOR: Record<Mood["level"], string> = { bad: "stroke-red-600 dark:stroke-red-400", watch: "stroke-amber-500", good: "stroke-emerald-600 dark:stroke-emerald-400" }

export function MoodBox({ mood }: { mood: Mood | null }) {
  const t = useTranslations("personCard")
  return (
    <section data-testid="card-mood" data-level={mood?.level ?? "unknown"} className="flex items-center gap-4 rounded-2xl border bg-card p-4">
      <Ring percent={mood?.score ?? 0} color={COLOR[mood?.level ?? "good"]}>
        <span className="text-2xl font-bold tabular-nums">{mood ? mood.score : "–"}</span>
        {mood && <span className="mt-1 text-[13px] text-muted-foreground">/ 100</span>}
      </Ring>
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-1 text-base font-semibold leading-tight">
          {mood ? t(`mood.${mood.level}`) : t("mood.unknown")}
          {mood && <Ask text={t("mood.hint")} />}
        </h2>
        {mood ? (
          <ul className="mt-1 flex flex-col gap-1">
            {mood.reasons.slice(0, 4).map((reason) => (
              <li key={reason.code} className="flex items-start gap-1.5 text-sm leading-snug">
                {reason.good ? <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <X aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />}
                <span className={cn(reason.good && "text-muted-foreground")}>{t(`mood.${reason.code}`, { value: reason.value ?? 0 })}</span>
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 text-sm leading-snug text-muted-foreground">{t("mood.unknownWhy")}</p>}
      </div>
    </section>
  )
}
