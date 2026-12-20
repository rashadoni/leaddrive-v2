/**
 * Who is told that an agent's request about a client is waiting: a new doctor,
 * a new client place, a change to a doctor (workplace, details), a client's
 * place on the map.
 *
 * The owner, 2026-12-20: «когда агенты посылают запрос про нового клиента либо
 * изменение по клиенту — в настройках сделай функцию, чтоб я мог выбирать, какой
 * роли приходило; в нашем случае Саида хочет, чтоб ей приходило всё, а она
 * админ». One company setting, the roles of MTM cards: a ticked role is told of
 * every request in its scope — the administrator of every agent's, a manager of
 * his line's, a supervisor of his team's (the scope the decision itself uses).
 * An unticked role is not told, and may still decide the request.
 *
 * A web administrator without a card counts as «ADMIN»: that is how the
 * decision routes see him too (`resolveMtmRouteActor`).
 *
 * Pure: the settings page, the PUT and the senders read it.
 */
export const MTM_AGENT_REQUEST_NOTIFY_ROLES = ["ADMIN", "MANAGER", "SUPERVISOR"] as const
export type MtmAgentRequestNotifyRole = (typeof MTM_AGENT_REQUEST_NOTIFY_ROLES)[number]

/** Every role that may decide — the behaviour before the setting existed. */
export const MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS: MtmAgentRequestNotifyRole[] = [...MTM_AGENT_REQUEST_NOTIFY_ROLES]

export const MTM_AGENT_REQUEST_NOTIFY_ROLES_KEY = "agentRequestNotifyRoles"

function isNotifyRole(value: unknown): value is MtmAgentRequestNotifyRole {
  return typeof value === "string" && (MTM_AGENT_REQUEST_NOTIFY_ROLES as readonly string[]).includes(value)
}

/** A stored value read back: known roles, each once, in the canonical order; anything unreadable is the default. */
export function coerceAgentRequestNotifyRoles(raw: unknown): MtmAgentRequestNotifyRole[] {
  if (!Array.isArray(raw)) return [...MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS]
  const chosen = new Set(raw.filter(isNotifyRole))
  return MTM_AGENT_REQUEST_NOTIFY_ROLES.filter((role) => chosen.has(role))
}

/**
 * A value the page sends: a list of known roles with at least one ticked —
 * with none, a request would wait unseen, as the new-doctor request of
 * 2026-10-20 did for twelve days.
 */
export function parseAgentRequestNotifyRoles(raw: unknown):
  | { success: true; data: MtmAgentRequestNotifyRole[] }
  | { success: false; code: "MTM_AGENT_REQUEST_ROLES_INVALID" | "MTM_AGENT_REQUEST_ROLES_EMPTY" } {
  if (!Array.isArray(raw) || raw.length > MTM_AGENT_REQUEST_NOTIFY_ROLES.length * 2 || !raw.every(isNotifyRole)) {
    return { success: false, code: "MTM_AGENT_REQUEST_ROLES_INVALID" }
  }
  const data = coerceAgentRequestNotifyRoles(raw)
  if (data.length === 0) return { success: false, code: "MTM_AGENT_REQUEST_ROLES_EMPTY" }
  return { success: true, data }
}

/** Whether a reviewer of this MTM role is told of agents' requests. */
export function isToldOfAgentRequests(roles: readonly string[], role: string | null | undefined): boolean {
  return typeof role === "string" && roles.includes(role)
}
