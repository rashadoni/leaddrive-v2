import { agentEligibleForQueue, normalizeRoutingSkills, type RoutingAgent, type RoutingQueue } from "@/lib/skill-routing/presentation"

/** Whose a request of this kind becomes, in the order auto-assign.ts decides. Pure. */
export function whoTakes(kind: string, queues: readonly RoutingQueue[], agents: readonly RoutingAgent[]): { outcome: "one_of" | "anybody" | "by_hand" | "nobody"; people: RoutingAgent[] } {
  const active = queues.filter((queue) => queue.isActive).sort((a, b) => b.priority - a.priority)
  const queue = active.find((item) => normalizeRoutingSkills(item.skills).includes(kind.toLowerCase())) ?? active.find((item) => item.skills.length === 0)
  const everybody = agents.filter((agent) => agent.isActive && agent.isAvailable)
  if (queue && !queue.autoAssign) return { outcome: "by_hand", people: [] }
  const people = queue ? agents.filter((agent) => agentEligibleForQueue(agent, queue)) : []
  if (people.length) return { outcome: "one_of", people }
  return everybody.length ? { outcome: "anybody", people: everybody } : { outcome: "nobody", people: [] }
}
