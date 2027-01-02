"use client"

import { Check, ChevronDown, ChevronUp, Phone, X } from "lucide-react"
import { useTranslations } from "next-intl"
import { Hint, HintValue } from "@/components/hint"
import { ROSTER_STATUS_TEXT_CLASS } from "@/components/mtm/live-map-roster"
import { AgentAvatar } from "@/components/mtm/agent-avatar"
import { FIELD_STATUS_LABEL_KEYS, type MtmDashboardAgent } from "@/lib/mtm-types"
import type { LiveMapDayStep } from "@/lib/mtm/live-map-day-steps"
import { cn } from "@/lib/utils"

const BUTTON = "inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-semibold hover:bg-muted [@media(pointer:coarse)]:min-h-11"

/**
 * Under the map, about the selected employee (owner 2027-01-02, mock-up
 * «Route & Field»): when he is at the next customer, how much road is left
 * today, how many visits are done, and the day as a chain of stops. The rest
 * of what is known about him is one press away, under his row in the list.
 */
export function LiveMapAgentPanel({ agent, steps, routeReady, roadLeft, visitMinutes, selectedStop, onSelectStop, formatTime, detailsOpen, onToggleDetails, onClose }: {
  agent: MtmDashboardAgent
  steps: readonly LiveMapDayStep[]
  routeReady: boolean
  /** The road left today, in words; null — the roads gave no answer or nothing is left. */
  roadLeft: string | null
  /** In a visit: how long, in words. */
  visitMinutes: string | null
  selectedStop: number | null
  onSelectStop: (orderIndex: number | null) => void
  formatTime: (value: string | null | undefined) => string
  detailsOpen: boolean
  onToggleDetails: () => void
  onClose: () => void
}) {
  const t = useTranslations("mtmMap")
  const next = agent.nextStop ?? null
  const inVisit = agent.fieldStatus === "CHECKED_IN"
  const status = FIELD_STATUS_LABEL_KEYS[agent.fieldStatus as keyof typeof FIELD_STATUS_LABEL_KEYS] ?? "offline"
  const facts: Array<{ id: string; value: string; label: string; hint: string; late?: boolean }> = []
  if (inVisit && visitMinutes) facts.push({ id: "visit", value: visitMinutes, label: t("panel.inVisit"), hint: t("panel.inVisitHint") })
  else if (next?.arrivesAt) {
    facts.push({
      id: "arrives", value: formatTime(next.arrivesAt), late: Boolean(next.lateMinutes), hint: t("panel.arrivesHint"),
      label: next.lateMinutes ? t("next.lateBy", { minutes: next.lateMinutes }) : t("panel.arrives"),
    })
  }
  if (roadLeft) facts.push({ id: "road", value: roadLeft, label: t("panel.roadLeft"), hint: t("panel.roadLeftHint") })
  if ((agent.routeTotal ?? 0) > 0) facts.push({ id: "visits", value: `${agent.routeVisited ?? 0} / ${agent.routeTotal}`, label: t("panel.visits"), hint: t("panel.visitsHint") })
  if (agent.battery != null) facts.push({ id: "battery", value: `${Math.round(agent.battery)}%`, label: t("panel.battery"), hint: t("hint.battery") })
  const now = next && !inVisit ? next.customerName : inVisit ? agent.openVisitCustomer : null

  return (
    <section data-testid="live-map-agent-panel" aria-label={agent.name} className="@container shrink-0 border-t border-border bg-card px-4 py-3 lg:px-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <AgentAvatar agentId={agent.agentId} name={agent.name} mapColor={agent.mapColor} className="h-11 w-11 text-sm" />
        <div className="min-w-0 flex-1 basis-44">
          <div className="flex flex-wrap items-center gap-x-2.5">
            <h2 className="min-w-0 text-lg font-semibold leading-6">{agent.name}</h2>
            <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium", ROSTER_STATUS_TEXT_CLASS[agent.fieldStatus])}>
              <span className="h-2 w-2 rounded-full bg-current" aria-hidden="true" />{t(`fieldStatus.${status}`)}
            </span>
          </div>
          <p className="text-sm text-muted-foreground" data-testid="live-map-agent-panel-now">
            {now ? t(inVisit ? "panel.at" : "panel.goingTo", { name: now }) : t(routeReady && steps.length === 0 ? "routeStop.none" : (agent.routeTotal ?? 0) > 0 && !next ? "panel.allDone" : "panel.noNext")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {agent.phone ? (
            <Hint text={agent.phone}>
              <a href={`tel:${agent.phone.replace(/[^\d+]/g, "")}`} data-testid="live-map-agent-call" className={BUTTON}><Phone className="h-4 w-4" aria-hidden="true" />{t("panel.call")}</a>
            </Hint>
          ) : null}
          <button type="button" aria-expanded={detailsOpen} onClick={onToggleDetails} data-testid="live-map-agent-more" className={BUTTON}>
            {detailsOpen ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
            {t(detailsOpen ? "panel.less" : "panel.more")}
          </button>
          <button type="button" onClick={onClose} data-testid="live-map-agent-close" className={BUTTON}><X className="h-4 w-4" aria-hidden="true" />{t("panel.close")}</button>
        </div>
      </div>

      {facts.length > 0 ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 @xl:grid-cols-4" data-testid="live-map-agent-facts">
          {facts.map((fact) => (
            <div key={fact.id} className="flex min-w-0 flex-col-reverse justify-end" data-testid={`live-map-agent-fact-${fact.id}`}>
              <dt className={cn("text-xs", fact.late ? "font-medium text-red-600 dark:text-red-400" : "text-muted-foreground")}><HintValue text={fact.hint}>{fact.label}</HintValue></dt>
              <dd className={cn("text-2xl leading-8 tabular-nums", fact.late && "text-red-600 dark:text-red-400")}>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {!routeReady ? <p className="mt-3 text-sm text-muted-foreground">{t("routeStop.loading")}</p> : steps.length > 0 ? (
        // A chain across; on a phone the same stops stand one under another.
        <ol className="mt-3 grid gap-y-2 @xl:grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] @xl:gap-y-3" data-testid="live-map-agent-chain">
          {steps.map((step, index) => {
            const done = step.state === "VISITED"
            const current = step.state === "IN_VISIT" || step.state === "NEXT"
            const time = step.state === "NEXT" && next?.pointId === step.pointId && next.arrivesAt
              ? formatTime(next.arrivesAt)
              : done ? formatTime(step.checkOutAt ?? step.checkInAt) || t("panel.done")
                : step.state === "SKIPPED" ? t("routeStopStatus.skipped") : formatTime(step.checkInAt ?? step.plannedTime)
            return (
              <li key={step.pointId} className="relative min-w-0">
                {index < steps.length - 1 ? <span aria-hidden="true" className={cn("absolute left-8 right-1 top-3 hidden h-0.5 @xl:block", done ? "bg-primary" : "bg-border")} /> : null}
                <button
                  type="button"
                  disabled={!step.onMap}
                  aria-pressed={selectedStop === step.orderIndex}
                  title={step.onMap ? step.name : `${step.name} — ${t("routeStop.noCoordinates")}`}
                  onClick={() => onSelectStop(selectedStop === step.orderIndex ? null : step.orderIndex)}
                  data-testid={`live-map-chain-stop-${step.orderIndex}`}
                  className="flex w-full min-w-0 items-center gap-3 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @xl:flex-col @xl:items-start @xl:gap-1 [@media(pointer:coarse)]:min-h-11"
                >
                  <span className={cn("relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 bg-card text-xs font-bold", done ? "border-primary bg-primary text-primary-foreground" : current ? "border-primary text-primary" : "border-border text-muted-foreground")}>
                    {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : step.sequence}
                  </span>
                  <span className="min-w-0 flex-1 @xl:w-full @xl:pr-2">
                    <span className={cn("block truncate text-sm", current ? "font-semibold" : "font-medium", selectedStop === step.orderIndex && "underline underline-offset-4")}>{step.name}</span>
                    <span className={cn("block truncate text-xs tabular-nums", step.overdueMinutes ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}>{time || "—"}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      ) : null}
    </section>
  )
}
