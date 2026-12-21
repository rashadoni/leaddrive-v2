import { FIELD_CARD_ROLES, fieldAccessOutcome, type FieldCardRole } from "@/lib/user-access-summary"
import { userOpensModule } from "@/lib/user-module-access"

/**
 * The roster behind Route & Field → "Access & permissions": every CRM login of
 * the organization, and the field scope it works with.
 *
 * Field scope is not a property of the login. It is the ACTIVE employee card
 * linked to it (resolveMtmRouteActor) — so "give this person access" means
 * create or link a card, "change what they see" means change the card's role,
 * and "take it away" means unlink it. This file turns the two lists the API
 * already serves (users, employee cards) into rows, and a chosen access level
 * into the writes that make it true. The writes go through the existing
 * admin-only, audited agent endpoints; nothing here widens who may do what.
 *
 * Only the people of this section are rows (owner, 2026-12-02: «показаны другие
 * пользователи, которые не имеют отношение к модулю… надо их ограничить»): a
 * login whose user card hides Route & Field is left out and counted in
 * `withoutAccess`. On Zeytun that was 13 of 18 — the boards team and the
 * office, each with an EMPLOYEE card for the timesheet and no field role. The
 * one exception stays a «hidden» row: a field card (agent, manager…) linked to
 * a login that hides the section — that person still works in the field from
 * the phone, and the admin must see it here.
 */

export interface AccessUser {
  id: string
  name: string
  email: string
  role: string
  isActive: boolean
  hiddenModules?: string[] | null
}

export interface AccessCard {
  id: string
  name: string
  email: string | null
  role: string
  status: string
  userId: string | null
  createdAt: string
  canPlanOwnRoutes?: boolean | null
  canSelfPublishRoutes?: boolean | null
  canTakeOrders?: boolean | null
  canUsePlanograms?: boolean | null
  /** The card this one reports to: who is in a manager's team. */
  managerId?: string | null
}

export type AccessRow =
  /** A CRM administrator: the whole organization, no card involved. */
  | { kind: "organization"; user: AccessUser }
  /** The module is hidden in this person's user card, yet they hold a field card. */
  | { kind: "hidden"; user: AccessUser }
  /** Works as this card. */
  | { kind: "card"; user: AccessUser; card: AccessCard; role: FieldCardRole }
  /**
   * No card: the module refuses them. `reusable` is an unlinked card that is
   * plainly the same person (same email) — granting access links it instead of
   * making a second card for someone who already reports from the field.
   */
  | { kind: "none"; user: AccessUser; reusable: AccessCard | null }

export const ACCESS_NONE = "none"
export type AccessChoice = FieldCardRole | typeof ACCESS_NONE

const oldestFirst = (a: AccessCard, b: AccessCard) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

export function buildAccessRoster(
  users: readonly AccessUser[],
  cards: readonly AccessCard[],
): { rows: AccessRow[]; mobileOnly: number; mobileCards: AccessCard[]; withoutAccess: number } {
  const active = cards.filter((card) => card.status === "ACTIVE")
  const reused = new Set<string>()
  let withoutAccess = 0
  const rows = users
    .filter((user) => user.isActive)
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((user): AccessRow[] => {
      // The card this login acts as: its oldest ACTIVE one, as the resolver picks.
      const card = active.filter((candidate) => candidate.userId === user.id).sort(oldestFirst)[0] ?? null
      const outcome = fieldAccessOutcome(user.role, card)
      if (outcome.kind === "organization") return [{ kind: "organization", user }]
      if (!userOpensModule(user, "mtm")) {
        if (outcome.kind === "card") return [{ kind: "hidden", user }]
        withoutAccess += 1
        return []
      }
      if (outcome.kind === "card" && card) return [{ kind: "card", user, card, role: outcome.role }]
      const email = user.email.trim().toLowerCase()
      const reusable = active
        .filter((candidate) => candidate.userId === null && candidate.email?.trim().toLowerCase() === email)
        .sort(oldestFirst)[0] ?? null
      if (reusable) reused.add(reusable.id)
      return [{ kind: "none", user, reusable }]
    })
  // Employees who work only in the phone app: in the same list (owner,
  // 2026-11-01: «не понятно что, для чего и как работает» — the agents, the
  // people this section is about, were one line under the table).
  const mobileCards = active.filter((card) => card.userId === null && !reused.has(card.id))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { rows, mobileOnly: mobileCards.length, mobileCards, withoutAccess }
}

/** The ACTIVE cards that report to `cardId`: a manager's team, by name. */
export function accessTeamOf(cardId: string, cards: readonly AccessCard[]): string[] {
  return cards.filter((card) => card.status === "ACTIVE" && card.managerId === cardId && card.id !== cardId)
    .map((card) => card.name)
    .sort((a, b) => a.localeCompare(b))
}

/**
 * Who `cardId` may report to, for the «reports to» select of its row (owner
 * 2026-12-03: role and manager are set on this page, not only in «Agentlər»)
 * and of the agent card form (owner 2026-12-07: «в списке и агенты
 * показываются»):
 * the ACTIVE leaders — whole organization, manager, supervisor — never the card
 * itself nor anyone under it (the server refuses a cycle; offering one would
 * only produce a refusal). The current manager stays offered whatever its
 * role, so the select shows what the card holds today.
 */
/** The fields `accessManagerOptions` reads; the agent card form passes its own card list. */
export type ManagerCandidate = Pick<AccessCard, "id" | "name" | "role" | "status" | "managerId">

export function accessManagerOptions(cardId: string, cards: readonly ManagerCandidate[]): Array<{ id: string; name: string }> {
  const below = new Set<string>([cardId])
  for (let grew = true; grew;) {
    grew = false
    for (const card of cards) {
      if (card.managerId && below.has(card.managerId) && !below.has(card.id)) {
        below.add(card.id)
        grew = true
      }
    }
  }
  const current = cards.find((card) => card.id === cardId)?.managerId ?? null
  return cards
    .filter((card) => card.id === current
      || (card.status === "ACTIVE" && LEADER_ROLES.has(card.role) && !below.has(card.id)))
    .map((card) => ({ id: card.id, name: card.name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

const LEADER_ROLES = new Set(["ADMIN", "MANAGER", "SUPERVISOR"])

export function accessChoiceOf(row: AccessRow): AccessChoice | null {
  if (row.kind === "card") return row.role
  if (row.kind === "none") return ACCESS_NONE
  return null
}

export interface AccessWrite {
  url: string
  method: "POST" | "PUT"
  body: Record<string, unknown>
}

/** The writes that take `row` to `choice`. Empty when nothing changes or nothing can. */
export function accessWrites(row: AccessRow, choice: AccessChoice): AccessWrite[] {
  if (choice !== ACCESS_NONE && !FIELD_CARD_ROLES.includes(choice)) return []
  if (row.kind === "card") {
    if (choice === row.role) return []
    const url = `/api/v1/mtm/agents/${row.card.id}`
    // Taking access away unlinks the login; the card and its history stay.
    return [{ url, method: "PUT", body: choice === ACCESS_NONE ? { userId: null } : { role: choice } }]
  }
  if (row.kind === "none") {
    if (choice === ACCESS_NONE) return []
    return row.reusable
      ? [{ url: `/api/v1/mtm/agents/${row.reusable.id}`, method: "PUT", body: { userId: row.user.id, role: choice } }]
      : [{ url: "/api/v1/mtm/agents", method: "POST", body: { name: row.user.name, role: choice, userId: row.user.id } }]
  }
  return []
}
