"use client"

/**
 * Who takes what: ask first («if such a request comes, whose is it?»), then the people with what each of them knows.
 * The answer follows the order the server assigns by (src/lib/auto-assign.ts): the first active queue of that kind, else
 * the queue for everything; in it, whoever knows the kind and is at work; nobody — the freest of all who are at work.
 */
import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowRight, Check, Loader2, Plus } from "lucide-react"
import { Chip } from "@/components/person-card/kit"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { DESK_BUTTON, Face, PANEL, Picture } from "@/components/support/desk/parts"
import { applyBulkSkillChange, normalizeRoutingSkills, type RoutingAgent, type RoutingQueue } from "@/lib/skill-routing/presentation"
import { whoTakes } from "@/lib/skill-routing/who-takes"
import { kindPicture } from "@/lib/ticketing/desk"
import { cn } from "@/lib/utils"

export function WhoTakes({ queues, agents, kinds, mayWrite, onAgents, onQueue }: { queues: RoutingQueue[]; agents: RoutingAgent[]; kinds: string[]; mayWrite: boolean; onAgents: (agents: RoutingAgent[]) => void; onQueue: () => Promise<void> | void }) {
  const t = useTranslations("serviceDesk.who")
  const [names, setNames] = useState<Record<string, string>>({})
  const [held, setHeld] = useState<Record<string, number> | null>(null)
  const [asked, setAsked] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let left = false
    const read = (path: string) => fetch(path).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    void read("/api/v1/ticket-categories?flat=true").then((body) => { if (!left && Array.isArray(body?.data?.categories)) setNames(Object.fromEntries((body.data.categories as Category[]).map((item) => [item.slug.toLowerCase(), item.name]))) })
    void read("/api/v1/tickets?scope=active&limit=500").then((body) => {
      if (left || !Array.isArray(body?.data?.tickets)) return
      const count: Record<string, number> = {}
      for (const row of body.data.tickets as Array<{ assignedTo?: string | null }>) if (row.assignedTo) count[row.assignedTo] = (count[row.assignedTo] ?? 0) + 1
      setHeld(count)
    })
    return () => { left = true }
  }, [])
  const kindName = (kind: string) => names[kind] ?? (t.has(`kind.${kind}`) ? t(`kind.${kind}`) : kind.replace(/[_-]+/g, " "))
  const kind = asked ?? kinds[0] ?? null
  const answer = useMemo(() => (kind ? whoTakes(kind, queues, agents) : null), [agents, kind, queues])
  const at = agents.filter((agent) => agent.isActive)

  // One press at a time: the server answers with the whole list, and two answers would undo each other.
  const press = async (agent: RoutingAgent, next: RoutingAgent, request: () => Promise<Response>) => {
    if (saving) return
    const before = agents
    setSaving(agent.id)
    setFailed(false)
    onAgents(agents.map((item) => (item.id === agent.id ? next : item)))
    const response = await request().catch(() => null)
    if (!response?.ok) { onAgents(before); setFailed(true) }
    setSaving(null)
  }
  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const know = (agent: RoutingAgent, skill: string) => {
    const mode = normalizeRoutingSkills(agent.skills).includes(skill) ? "remove" : "add"
    setAsked(skill)
    void press(agent, { ...agent, skills: applyBulkSkillChange(agent.skills, [skill], mode) }, () => fetch("/api/v1/skill-routing/agents", json("PATCH", { agentIds: [agent.id], skills: [skill], mode })))
  }
  const makeQueue = async (made: string) => {
    setSaving(QUEUE)
    setFailed(false)
    const response = await fetch("/api/v1/ticket-queues", json("POST", { name: kindName(made), skills: [made], autoAssign: true, isActive: true })).catch(() => null)
    if (response?.ok) await onQueue()
    else setFailed(true)
    setSaving(null)
  }
  const come = (agent: RoutingAgent) => void press(agent, { ...agent, isAvailable: !agent.isAvailable }, () => fetch("/api/v1/skill-routing/agents", json("PUT", { agentId: agent.id, isAvailable: !agent.isAvailable })))

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" data-testid="who-takes">
      {kind && answer && (
        <section className="grid gap-3 rounded-[22px] bg-orange-50 p-5 sm:p-6 dark:bg-orange-500/10" data-testid="who-asks" data-outcome={answer.outcome}>
          <p className="text-sm font-bold text-orange-800 dark:text-orange-300">{t("try")}</p>
          <h2 className="text-balance text-xl font-extrabold leading-tight tracking-tight sm:text-2xl">{t("question")}</h2>
          <div className="flex flex-wrap gap-2">{kinds.map((item) => <Chip key={item} pressed={item === kind} testId={`who-kind-${item}`} onClick={() => setAsked(item)} icon={<Picture name={kindPicture(item, names[item])} className="h-6 w-6" />}>{kindName(item)}</Chip>)}</div>
          <div aria-live="polite" className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2" data-testid="who-answer">
            <ArrowRight aria-hidden className="h-5 w-5 shrink-0 text-orange-800 dark:text-orange-300" />
            {answer.outcome === "nobody" || answer.outcome === "by_hand" ? <b className="text-lg text-red-700 dark:text-red-300">{t(answer.outcome)}</b> : answer.people.slice(0, 5).map((agent) => <span key={agent.id} className="flex items-center gap-2 text-lg font-bold"><Face name={agent.name} size="sm" />{agent.name}</span>)}
          </div>
          {(answer.outcome === "one_of" && answer.people.length > 1) || answer.outcome === "anybody" || answer.outcome === "no_queue" ? <p className="text-sm text-muted-foreground">{t(answer.outcome)}</p> : null}
          {answer.outcome === "no_queue" && mayWrite && <Button type="button" data-testid="who-make-queue" disabled={saving !== null} onClick={() => void makeQueue(kind)} className={cn(DESK_BUTTON, "justify-self-start")}>{saving === QUEUE ? <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" /> : <Plus aria-hidden />}{t("makeQueue")}</Button>}
        </section>
      )}
      {failed && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">{t("failed")}</p>}
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr))]">
        {at.map((agent) => {
          const skills = normalizeRoutingSkills(agent.skills)
          const taking = answer?.outcome === "one_of" && answer.people.some((person) => person.id === agent.id)
          return (
            <section key={agent.id} data-testid="who-person" data-agent={agent.id} className={cn(PANEL, "grid min-w-0 content-start gap-3", taking && "ring-2 ring-orange-600 dark:ring-orange-500")}>
              <div className="flex flex-wrap items-center gap-3">
                <Face name={agent.name} />
                <div className="min-w-[8.5rem] flex-1"><h3 className="text-lg font-bold leading-tight">{agent.name}</h3>{held && <p className="text-sm text-muted-foreground">{t("now", { n: held[agent.id] ?? 0 })}</p>}</div>
                <span className="flex items-center gap-2 text-sm">{saving === agent.id && <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />}{t(agent.isAvailable ? "here" : "away")}<Switch checked={agent.isAvailable} disabled={!mayWrite || saving !== null} onCheckedChange={() => come(agent)} aria-label={t("switch", { name: agent.name })} data-testid={`who-here-${agent.id}`} /></span>
              </div>
              <div className="flex flex-wrap gap-2">
                {(mayWrite ? kinds : skills).map((item) => <Chip key={item} pressed={skills.includes(item)} disabled={!mayWrite || saving !== null} testId={`who-knows-${agent.id}-${item}`} onClick={() => know(agent, item)} icon={skills.includes(item) ? <Check aria-hidden className="h-4 w-4" /> : undefined}>{kindName(item)}</Chip>)}
                {skills.length === 0 && !mayWrite && <p className="text-sm text-muted-foreground">{t("knowsNothing")}</p>}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

/** In `saving`: a queue is being made, not somebody's mark. */
const QUEUE = "queue"
type Category = { slug: string; name: string }
