"use client"

/** How things stand with the customer: a number, a word, and the reasons that make it — each goes when it is dealt with. */
import { useTranslations } from "next-intl"
import { Check, CircleHelp, X } from "lucide-react"
import { Hint } from "@/components/hint"
import type { Mood } from "@/lib/person-card/model"
import { cn } from "@/lib/utils"
import { HalfDial } from "./lead-hero"

const COLOR: Record<Mood["level"], string> = { bad: "#ff8a6b", watch: "#ffb03a", good: "#5fce97" }

export function MoodDial({ mood }: { mood: Mood | null }) {
  const t = useTranslations("personCard")
  return (
    <section data-tour-id="contact-mood" data-testid="card-mood" data-level={mood?.level ?? "unknown"} className="flex items-center gap-5 border-t border-white/15 pt-4 @[760px]:flex-col @[760px]:justify-center @[760px]:gap-2.5 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
      <HalfDial value={mood ? mood.score : null} color={COLOR[mood?.level ?? "good"]} />
      <div className="flex min-w-0 flex-col gap-1 @[760px]:items-center">
        <h2 className="flex items-center gap-1 text-lg font-bold leading-snug">
          {mood ? t(`mood.${mood.level}`) : t("mood.unknown")}
          {mood && (
            <Hint text={t("mood.hint")}>
              <button type="button" aria-label={t("w.what")} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#dcc9ba] hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"><CircleHelp className="h-4 w-4" /></button>
            </Hint>
          )}
        </h2>
        {mood ? (
          <ul className="flex flex-col gap-1">
            {mood.reasons.slice(0, 4).map((reason) => (
              <li key={reason.code} className="flex items-start gap-1.5 text-sm leading-snug">
                {reason.good ? <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-[#5fce97]" /> : <X aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-[#ff8a6b]" />}
                <span className={cn(reason.good && "text-[#dcc9ba]")}>{t(`mood.${reason.code}`, { value: reason.value ?? 0 })}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm leading-snug text-[#dcc9ba] @[760px]:text-center">{t("mood.unknownWhy")}</p>}
      </div>
    </section>
  )
}
