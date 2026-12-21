"use client"

/**
 * «Does the client choose who takes them?» — two cards, one answer
 * (src/lib/booking/vocabulary.ts, `clientPicksHost`).
 *
 * The same two cards in both places the question is asked: the services
 * screen's «names in your company» card, and step one of «İlk addımlar». Each
 * card says what the client will see, because «yes / no» alone does not tell
 * a salon owner what changes on the link they send.
 */
import { useId } from "react"
import { useTranslations } from "next-intl"
import { cn } from "@/lib/utils"

export function BookingHostChoice({ value, onChange, disabled }: {
  value: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
}) {
  const t = useTranslations("booking")
  const id = useId()
  const options = [
    { picks: true, title: t("hostChoiceYes"), hint: t("hostChoiceYesHint") },
    { picks: false, title: t("hostChoiceNo"), hint: t("hostChoiceNoHint") },
  ]
  return <fieldset className="min-w-0 space-y-2" disabled={disabled}>
    <legend className="text-sm font-semibold">{t("hostChoiceTitle")}</legend>
    <div className="grid gap-2 sm:grid-cols-2">
      {options.map((option) => {
        const checked = value === option.picks
        return <label
          key={String(option.picks)}
          className={cn(
            "flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border bg-card p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
            checked ? "border-primary ring-1 ring-primary/30" : "border-border hover:border-primary/40",
          )}
        >
          <input
            type="radio"
            name={`${id}-host-choice`}
            className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[hsl(var(--primary))]"
            checked={checked}
            onChange={() => onChange(option.picks)}
          />
          <span className="min-w-0">
            <span className="block text-sm font-semibold">{option.title}</span>
            <span className="mt-0.5 block text-sm text-muted-foreground">{option.hint}</span>
          </span>
        </label>
      })}
    </div>
  </fieldset>
}
