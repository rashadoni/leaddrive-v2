/**
 * Who decides a request, as people.
 *
 * A step names a place («the manager», «Rauf», «administrators»); the people
 * are found when the request is sent and written on it, so a request under way
 * does not change hands because somebody edited the kind.
 *
 *  - Nobody decides their own request: the one who asks is taken out of every
 *    step, and a step left empty goes to the administrators. Only when the one
 *    who asks is the organization's only administrator do they decide it
 *    themselves — and the record says so.
 *  - No manager on the card, a manager who left, a person who cannot open the
 *    section — administrators again.
 *  - The same single person twice in a row is asked once.
 *  - An absent approver's deputy decides for them (`UserApprovalDelegate`, the
 *    one contracts use); whose deputy they were stays on the step.
 */
import type { Prisma } from "@prisma/client"
import { userOpensModule } from "@/lib/user-module-access"
import { stepsFor, type TypeStep } from "@/lib/requests/types"

type Db = Pick<Prisma.TransactionClient, "user" | "userApprovalDelegate">

export interface ResolvedStep {
  /** `admin`: the place the kind names had nobody to decide. */
  who: "manager" | "user" | "role" | "admin"
  above: number | null
  approverIds: string[]
}

interface Person { id: string; role: string; hiddenModules: unknown; managerId: string | null }

async function workingPeople(db: Db, orgId: string): Promise<Person[]> {
  const people = (await db.user.findMany({
    where: { organizationId: orgId, isActive: true, anonymizedAt: null, role: { not: "reviewer" } },
    select: { id: true, role: true, hiddenModules: true, managerId: true },
    orderBy: { createdAt: "asc" },
  })) as Person[]
  return people.filter((person) => userOpensModule(person, "approvals"))
}

export async function resolveSteps(db: Db, orgId: string, requesterId: string, steps: readonly TypeStep[], amount: number | null | undefined): Promise<ResolvedStep[]> {
  const people = await workingPeople(db, orgId)
  const known = new Set(people.map((p) => p.id))
  const requester = (await db.user.findFirst({ where: { id: requesterId, organizationId: orgId }, select: { managerId: true } })) as { managerId: string | null } | null
  const admins = people.filter((p) => p.role === "admin").map((p) => p.id)
  const otherAdmins = admins.filter((id) => id !== requesterId)
  const fallback = otherAdmins.length > 0 ? otherAdmins : admins

  const resolved: ResolvedStep[] = []
  for (const step of stepsFor(steps, amount)) {
    const wanted =
      step.who === "manager" ? [requester?.managerId ?? ""]
      : step.who === "user" ? (step.userIds ?? [])
      : people.filter((p) => p.role === step.role).map((p) => p.id)
    const found = wanted.filter((id) => known.has(id) && id !== requesterId)
    const next: ResolvedStep = found.length > 0
      ? { who: step.who, above: step.above ?? null, approverIds: found }
      : { who: "admin", above: step.above ?? null, approverIds: fallback }
    if (next.approverIds.length === 0) continue
    const same = resolved.some((earlier) => earlier.approverIds.length === next.approverIds.length && earlier.approverIds.every((id) => next.approverIds.includes(id)))
    if (!same) resolved.push(next)
  }
  return resolved
}

/** Deputies today: approver → the one who stands in. */
export async function deputiesOf(db: Db, orgId: string, approverIds: readonly string[], at: Date): Promise<Map<string, string>> {
  if (approverIds.length === 0) return new Map()
  const rows = (await db.userApprovalDelegate.findMany({
    where: { organizationId: orgId, fromUserId: { in: [...approverIds] }, isActive: true, startDate: { lte: at }, endDate: { gte: at }, toUser: { isActive: true, anonymizedAt: null } },
    orderBy: { startDate: "asc" },
    select: { fromUserId: true, toUserId: true, toUser: { select: { role: true, hiddenModules: true } } },
  })) as Array<{ fromUserId: string; toUserId: string; toUser: { role: string; hiddenModules: unknown } }>
  return new Map(rows.filter((row) => row.toUser.role !== "reviewer" && userOpensModule(row.toUser, "approvals")).map((row) => [row.fromUserId, row.toUserId]))
}

/** The people who hear about an active step: each approver, or the deputy while they are away. */
export async function askedPeople(db: Db, orgId: string, step: { approverIds: readonly string[] }, requesterId: string, at: Date): Promise<string[]> {
  const deputies = await deputiesOf(db, orgId, step.approverIds, at)
  return [...new Set(step.approverIds.map((id) => {
    const deputy = deputies.get(id)
    return deputy && deputy !== requesterId ? deputy : id
  }))]
}

export type Standing = { ok: true; onBehalfOf: string | null } | { ok: false; reason: "OWN_REQUEST" | "NOT_YOURS" }

/** Whether this person may decide the step — read inside the transaction that decides it. */
export async function standingOn(
  db: Db,
  orgId: string,
  person: { userId: string; role: string },
  step: { approverIds: readonly string[] },
  requesterId: string,
  at: Date,
): Promise<Standing> {
  const named = step.approverIds.includes(person.userId)
  const admin = person.role === "admin" || person.role === "superadmin"
  // named on their own request only when there was nobody else (resolveSteps)
  if (person.userId === requesterId) return named && admin ? { ok: true, onBehalfOf: null } : { ok: false, reason: "OWN_REQUEST" }
  if (named) return { ok: true, onBehalfOf: null }
  const deputies = await deputiesOf(db, orgId, step.approverIds, at)
  const absent = [...deputies].find(([, deputy]) => deputy === person.userId)?.[0]
  if (absent) return { ok: true, onBehalfOf: absent }
  // an administrator unblocks a request whose people left or are silent; the record names them
  return admin ? { ok: true, onBehalfOf: null } : { ok: false, reason: "NOT_YOURS" }
}
