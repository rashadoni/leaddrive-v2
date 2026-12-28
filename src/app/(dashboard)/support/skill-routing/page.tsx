"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { AlertCircle, ChevronDown, Network } from "lucide-react"

import { HelpButton } from "@/components/help/help-button"
import { WhoTakes } from "@/components/support/desk/desk-who"
import { SupportPageShell } from "@/components/support/support-page-shell"
import { AgentSkillsManager } from "@/components/support/agent-skills-manager"
import { QueueManager } from "@/components/support/queue-manager"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { useAutoTour, useTour } from "@/components/tour/tour-provider"
import { Button } from "@/components/ui/button"
import {
  normalizeRoutingSkills,
  routingCoverage,
  type RoutingAgent,
  type RoutingQueue,
} from "@/lib/skill-routing/presentation"

type MobileView = "queues" | "agents"

export default function SkillRoutingPage() {
  const t = useTranslations("skillRouting")
  const td = useTranslations("serviceDesk.who")
  useAutoTour("skillRouting")
  const { activeTour, currentStep } = useTour()
  const [queues, setQueues] = useState<RoutingQueue[]>([])
  const [agents, setAgents] = useState<RoutingAgent[]>([])
  const [selectedQueueId, setSelectedQueueId] = useState<string | null>(null)
  const [preferredMobileView, setMobileView] = useState<MobileView>("queues")
  const [queuesLoading, setQueuesLoading] = useState(true)
  const [agentsLoading, setAgentsLoading] = useState(true)
  const [queuesError, setQueuesError] = useState("")
  const [agentsError, setAgentsError] = useState("")
  const [queuesErrorRetryable, setQueuesErrorRetryable] = useState(true)
  const [agentsErrorRetryable, setAgentsErrorRetryable] = useState(true)
  const [queueCanWrite, setQueueCanWrite] = useState(false)
  const [agentCanWrite, setAgentCanWrite] = useState(false)

  const loadQueues = useCallback(async () => {
    let retryable = true
    setQueuesLoading(true)
    setQueuesError("")
    setQueuesErrorRetryable(true)
    try {
      const response = await fetch("/api/v1/ticket-queues")
      const payload = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(payload?.data)) {
        retryable = response.status !== 403
        throw new Error(response.status === 403 ? t("permissionDenied") : t("queuesLoadFailed"))
      }
      setQueues(payload.data)
      setQueueCanWrite(Boolean(payload.permissions?.canWrite))
    } catch (caught) {
      setQueuesError(caught instanceof Error ? caught.message : t("queuesLoadFailed"))
      setQueuesErrorRetryable(retryable)
    } finally {
      setQueuesLoading(false)
    }
  }, [t])

  const loadAgents = useCallback(async () => {
    let retryable = true
    setAgentsLoading(true)
    setAgentsError("")
    setAgentsErrorRetryable(true)
    try {
      const response = await fetch("/api/v1/skill-routing/agents", {
        headers: { "x-skill-routing-view": "routing" },
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(payload?.data)) {
        retryable = response.status !== 403
        throw new Error(response.status === 403 ? t("permissionDenied") : t("agentsLoadFailed"))
      }
      setAgents(payload.data)
      setAgentCanWrite(Boolean(payload.permissions?.canWrite))
    } catch (caught) {
      setAgentsError(caught instanceof Error ? caught.message : t("agentsLoadFailed"))
      setAgentsErrorRetryable(retryable)
    } finally {
      setAgentsLoading(false)
    }
  }, [t])

  useEffect(() => {
    void Promise.allSettled([loadQueues(), loadAgents()])
  }, [loadAgents, loadQueues])

  useEffect(() => {
    if (queues.length === 0) {
      setSelectedQueueId(null)
      return
    }
    if (!selectedQueueId || !queues.some((queue) => queue.id === selectedQueueId)) {
      setSelectedQueueId(queues[0].id)
    }
  }, [queues, selectedQueueId])

  const selectedQueue = queues.find((queue) => queue.id === selectedQueueId) ?? null
  const coverage = useMemo(() => routingCoverage(queues, agents), [agents, queues])
  const availableSkills = useMemo(() => normalizeRoutingSkills([
    ...queues.flatMap((queue) => queue.skills),
    ...agents.flatMap((agent) => agent.skills),
  ]), [agents, queues])
  const partial = Boolean(queuesError) !== Boolean(agentsError) && !queuesLoading && !agentsLoading

  // Reveal the target panel during the tour, without overwriting the user's selected tab.
  const mobileView = activeTour === "skillRouting" && currentStep > 0
    ? currentStep === 1 ? "queues" : "agents"
    : preferredMobileView

  // Once shown it stays while the queues are read again: a question asked there must not be forgotten.
  const [ready, setReady] = useState(false)
  useEffect(() => { if (!queuesLoading && !agentsLoading) setReady(true) }, [agentsLoading, queuesLoading])

  // The tour points at the queues and the skills inside the fold.
  const [more, setMore] = useState(false)
  useEffect(() => { if (activeTour === "skillRouting" && currentStep > 0) setMore(true) }, [activeTour, currentStep])

  const selectQueue = (id: string) => {
    setSelectedQueueId(id)
    setMobileView("agents")
  }

  return (
    <SupportPageShell
      data-testid="skill-routing-workspace"
      data-state={queuesLoading || agentsLoading ? "loading" : queuesError && agentsError ? "error" : partial ? "partial" : "ready"}
      title={<span data-tour-id="sr-header">{td("title")}</span>}
      description={td("subtitle")}
      leading={<Network className="h-5 w-5" aria-hidden="true" />}
      utilities={<><TourReplayButton tourId="skillRouting" /><HelpButton slug="skill-routing" /></>}
    >

      {partial && <div role="status" className="flex items-start gap-2 rounded-lg border p-3 text-sm" data-testid="skill-routing-partial"><AlertCircle className="mt-0.5 h-4 w-4 text-muted-foreground" /><div><p className="font-medium">{t("partialDataTitle")}</p><p className="text-muted-foreground">{queuesError ? t("partialQueuesMissing") : t("partialAgentsMissing")}</p></div></div>}

      {!queueCanWrite && !agentCanWrite && !queuesLoading && !agentsLoading && !queuesError && !agentsError && <p className="rounded-lg border p-3 text-sm text-muted-foreground" data-testid="skill-routing-read-only">{t("readOnlyHint")}</p>}

      {ready && !queuesError && !agentsError && agents.length > 0 && <WhoTakes queues={queues} agents={agents} kinds={availableSkills} mayWrite={agentCanWrite} onAgents={setAgents} onQueue={loadQueues} />}

      <details data-testid="skill-routing-more" open={more || Boolean(queuesError || agentsError) || (!agentsLoading && agents.length === 0)} onToggle={(event) => setMore(event.currentTarget.open)} className="group rounded-[22px] border bg-card">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-[22px] px-5 py-4 text-base font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">{td("more")}<ChevronDown aria-hidden className="h-5 w-5 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" /></summary>
        <div className="grid gap-4 p-4 pt-0">
      <section aria-label={t("coverageTitle")} className="grid grid-cols-3 divide-x rounded-xl border bg-card" data-testid="skill-routing-coverage">
        <div className="p-2 sm:p-3"><p className="text-lg font-semibold tabular-nums" data-testid="skill-routing-active-queues">{coverage.activeQueues.length}</p><p className="text-[11px] leading-4 text-muted-foreground sm:text-xs">{t("activeQueuesSummary")}</p></div>
        <div className="p-2 sm:p-3"><p className="text-lg font-semibold tabular-nums" data-testid="skill-routing-queues-uncovered">{coverage.uncoveredQueues.length}</p><p className="text-[11px] leading-4 text-muted-foreground sm:text-xs">{t("uncoveredQueuesSummary")}</p></div>
        <div className="p-2 sm:p-3"><p className="text-lg font-semibold tabular-nums" data-testid="skill-routing-agents-without-skills">{coverage.agentsWithoutSkills.length}</p><p className="text-[11px] leading-4 text-muted-foreground sm:text-xs">{t("agentsWithoutSkillsSummary")}</p></div>
      </section>

      <div className="grid grid-cols-2 gap-2 lg:hidden" role="tablist" aria-label={t("mobileViews")}>
        <Button type="button" role="tab" aria-selected={mobileView === "queues"} variant={mobileView === "queues" ? "secondary" : "outline"} className="min-h-11" onClick={() => setMobileView("queues")} data-testid="skill-routing-tab-queues">{t("queuesTab")}</Button>
        <Button type="button" role="tab" aria-selected={mobileView === "agents"} variant={mobileView === "agents" ? "secondary" : "outline"} className="min-h-11" onClick={() => setMobileView("agents")} data-testid="skill-routing-tab-agents">{t("agentsTab")}</Button>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div data-tour-id="sr-queues" className={mobileView === "queues" ? "block" : "hidden lg:block"}>
          <QueueManager queues={queues} agents={agents} selectedQueueId={selectedQueueId} canWrite={queueCanWrite} loading={queuesLoading} error={queuesError} errorRetryable={queuesErrorRetryable} onSelect={selectQueue} onRetry={() => void loadQueues()} onQueuesChange={setQueues} onReload={() => void loadQueues()} />
        </div>
        <div data-tour-id="sr-agents" className={mobileView === "agents" ? "block" : "hidden lg:block"}>
          <AgentSkillsManager agents={agents} selectedQueue={selectedQueue} availableSkills={availableSkills} canWrite={agentCanWrite} loading={agentsLoading} error={agentsError} errorRetryable={agentsErrorRetryable} onRetry={() => void loadAgents()} onAgentsChange={setAgents} />
        </div>
      </div>
      <details className="order-last rounded-lg border px-3 py-2 text-sm lg:order-none">
        <summary className="min-h-11 cursor-pointer rounded-sm py-2 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("howItWorksTitle")}</summary>
        <p className="pb-2 text-muted-foreground">{t("howItWorksBody")}</p>
      </details>
        </div>
      </details>
    </SupportPageShell>
  )
}
