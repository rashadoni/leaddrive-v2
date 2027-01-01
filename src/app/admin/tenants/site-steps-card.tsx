"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { Card } from "@/components/ui/card"
import type { SiteFunnel } from "@/lib/site-steps/steps"

/** From the marketing site to a sale (src/lib/site-steps): how many reached each step, and where most of them stop. */
export function SiteStepsCard({ funnels }: { funnels: SiteFunnel[] }) {
  const t = useTranslations("admin.siteSteps")
  const [chosen, setChosen] = useState(0)
  const funnel = funnels[chosen]
  if (!funnel) return null
  const most = Math.max(1, ...funnel.steps.map((row) => row.count))
  const worst = funnel.steps.findIndex((row) => row.step === funnel.worst)
  const counted = funnels.some((one) => one.steps.some((row) => row.count > 0))
  return (
    <Card className="overflow-hidden" data-testid="site-steps-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{t("title")}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex rounded-lg border p-0.5">
          {funnels.map((one, index) => (
            <button key={one.days} type="button" aria-pressed={index === chosen} onClick={() => setChosen(index)}
              className={`min-h-9 rounded-md px-3 text-sm font-medium ${index === chosen ? "bg-foreground text-background" : "hover:bg-muted"}`}>
              {t("days", { days: one.days })}
            </button>
          ))}
        </div>
      </div>
      {!counted ? <p className="px-4 py-6 text-sm text-muted-foreground">{t("empty")}</p> : (
        <div className="space-y-4 px-4 py-4">
          {worst > 0 && (
            <p className="rounded-lg bg-primary/10 px-3 py-2 text-sm font-medium" data-testid="site-steps-worst">
              {t("worst", { from: t(`steps.${funnel.steps[worst - 1].step}`), to: t(`steps.${funnel.steps[worst].step}`) })}
            </p>
          )}
          <ol className="space-y-2">
            {funnel.steps.map((row) => (
              <li key={row.step} data-testid={`site-step-${row.step}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[12rem_minmax(0,1fr)_14rem]">
                <span className="text-sm">{t(`steps.${row.step}`)}</span>
                <span className="order-last col-span-2 block h-6 overflow-hidden rounded bg-muted sm:order-none sm:col-span-1" aria-hidden>
                  <span className={`block h-full rounded ${row.step === funnel.worst ? "bg-primary" : "bg-foreground/80"}`} style={{ width: `${(row.count / most) * 100}%` }} />
                </span>
                <span className="text-sm tabular-nums"><b className="text-base">{row.count}</b>{row.percent !== null && <span className="ml-2 text-muted-foreground">{t("of", { percent: row.percent })}</span>}</span>
              </li>
            ))}
          </ol>
          {funnel.sources.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold">{t("sources")}</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {funnel.sources.map((row) => <li key={row.source} className="rounded-lg border px-3 py-1.5 text-sm">{t(`source.${row.source}`)} <b className="tabular-nums">{row.count}</b></li>)}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("note")}</p>
        </div>
      )}
    </Card>
  )
}
