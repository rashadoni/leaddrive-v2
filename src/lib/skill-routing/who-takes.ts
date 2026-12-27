import { agentEligibleForQueue, normalizeRoutingSkills, type RoutingAgent, type RoutingQueue } from "@/lib/skill-routing/presentation"

/** Whose a request of this kind becomes, in the order auto-assign.ts decides. Pure. */
export function whoTakes(kind: string, queues: readonly RoutingQueue[], agents: readonly RoutingAgent[]): { outcome: "one_of" | "no_queue" | "anybody" | "by_hand" | "nobody"; people: RoutingAgent[] } {
  const active = queues.filter((queue) => queue.isActive).sort((a, b) => b.priority - a.priority)
  const queue = active.find((item) => normalizeRoutingSkills(item.skills).includes(kind.toLowerCase())) ?? active.find((item) => item.skills.length === 0)
  const everybody = agents.filter((agent) => agent.isActive && agent.isAvailable)
  if (queue && !queue.autoAssign) return { outcome: "by_hand", people: [] }
  const people = queue ? agents.filter((agent) => agentEligibleForQueue(agent, queue)) : []
  if (people.length) return { outcome: "one_of", people }
  // Somebody is marked as knowing it, but the server looks for a queue first: without one the mark is never read.
  if (!queue && everybody.some((agent) => normalizeRoutingSkills(agent.skills).includes(kind.toLowerCase()))) return { outcome: "no_queue", people: everybody }
  return everybody.length ? { outcome: "anybody", people: everybody } : { outcome: "nobody", people: [] }
}
