"use client"

import { useTranslations } from "next-intl"
import { Camera, CalendarDays, MapPin } from "lucide-react"
import { cn } from "@/lib/utils"
import { ORDER_RULE_KEYS, ORDER_RULE_LEVELS, ORDER_RULE_SETTING, coerceOrderRuleLevel, type OrderRuleKey, type OrderRuleLevel } from "@/lib/mtm/agent-order-rules"

const ICONS: Record<OrderRuleKey, typeof Camera> = { atClient: MapPin, routeDay: CalendarDays, shelfPhoto: Camera }

/**
 * «Sifariş qaydaları» (owner, 2026-12-24): three rules for an agent's order,
 * each one choice of three — «Yoxdur / Var / Məcburi», the words the visit
 * steps already use. Changes go with the page's one «Yadda saxla».
 */
export function AgentOrderRuleSettings({ settings, disabled, onChange }: {
  settings: Record<string, unknown>
  disabled: boolean
  onChange: (key: string, level: OrderRuleLevel) => void
}) {
  const ts = useTranslations("mtmSettingsPage")
  return (
    <div data-testid="mtm-order-rules" className="space-y-2.5">
      {ORDER_RULE_KEYS.map((rule) => {
        const key = ORDER_RULE_SETTING[rule]
        const level = coerceOrderRuleLevel(settings[key])
        const Icon = ICONS[rule]
        return (
          <div
            key={rule}
            data-order-rule={rule}
            data-level={level}
            className={cn(
              "flex flex-wrap items-center gap-3 rounded-2xl border-2 px-3.5 py-3 sm:flex-nowrap",
              level === "off" ? "border-transparent bg-muted/60" : "border-primary/60 bg-card",
            )}
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white shadow-sm dark:bg-zinc-800">
              <Icon className="h-5 w-5 text-orange-600" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-foreground">{ts(`orderRules.${rule}.name`)}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{ts(`orderRules.${rule}.what`)}</span>
              <span data-testid={`mtm-order-rule-now-${rule}`} className="mt-1 block text-xs font-semibold text-foreground/80">
                {ts(`orderRules.${rule}.${level}`)}
              </span>
            </span>
            <span role="radiogroup" aria-label={ts(`orderRules.${rule}.name`)} className="inline-flex shrink-0 gap-0.5 rounded-xl border border-border bg-card p-0.5">
              {ORDER_RULE_LEVELS.map((candidate) => {
                const chosen = candidate === level
                return (
                  <button
                    key={candidate}
                    type="button"
                    role="radio"
                    aria-checked={chosen}
                    data-level={candidate}
                    data-crm-color-role="toggle"
                    disabled={disabled}
                    onClick={() => { if (!chosen) onChange(key, candidate) }}
                    className={cn(
                      "min-h-9 rounded-[10px] px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                      chosen
                        ? candidate === "required" ? "bg-orange-600 text-white" : "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                        : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {ts(`orderRules.levels.${candidate}`)}
                  </button>
                )
              })}
            </span>
          </div>
        )
      })}
      <p className="text-xs text-muted-foreground">{ts("orderRules.note")}</p>
    </div>
  )
}
