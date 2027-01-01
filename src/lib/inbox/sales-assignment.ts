import { baseRoleOf, workingAs } from "@/lib/role-ids"
import type { PrismaClient } from "@prisma/client"
import { checkPermission, type Role } from "@/lib/permissions"

export const ACTIVE_LEAD_STATUSES = ["new", "contacted", "qualified"] as const

export type SalesAssignmentCandidate = {
  id: string
  name: string
  activeLeadCount: number
  recommended: boolean
  /** Named for a stand-in only: the dialog says whose role it is, since it is not «Sales». */
  role?: string
}

/** Somebody who cannot work leads today and could be given the «Sales» role from the dialog. */
export type SalesPromotionCandidate = { id: string; name: string; role: string }

/**
 * Who a conversation's lead can go to (owner, 2026-12-06: in an organization with nobody in the
 * «Sales» role the dialog said «add a seller first» and the lead could not be created at all).
 *
 *  - `candidates` — the sellers, least loaded first. With at least one of them nothing else is offered.
 *  - `standIns` — only when there is no seller: the people already working here whose role may work
 *    leads (administrator, manager, a seller marked unavailable). The lead goes to one of them and
 *    nobody's role changes.
 *  - `promotable` — only when there is no seller and only for somebody who may change roles: the
 *    rest of the staff, who can be made sellers from the dialog (the ordinary user update does it).
 */
export type LeadAssignmentOptions = {
  candidates: SalesAssignmentCandidate[]
  standIns: SalesAssignmentCandidate[]
  promotable: SalesPromotionCandidate[]
}

type AssignmentDb = Pick<PrismaClient, "user" | "lead">
type Person = { id: string; name: string; email: string; role?: string }

/** A role that can open and work a lead it is given. An unknown (custom) role cannot. */
export function roleWorksLeads(role: string): boolean {
  return checkPermission(role as Role, "leads", "write")
}

export function rankSalesAssignees(
  users: Person[],
  loads: { assignedTo: string | null; _count: { _all: number } }[],
): SalesAssignmentCandidate[] {
  const countByUser = new Map(
    loads
      .filter((row): row is typeof row & { assignedTo: string } => Boolean(row.assignedTo))
      .map((row) => [row.assignedTo, row._count._all]),
  )
  const ranked = users
    .map((user) => ({
      id: user.id,
      name: user.name || user.email,
      activeLeadCount: countByUser.get(user.id) ?? 0,
      recommended: false,
      ...(user.role ? { role: user.role } : {}),
    }))
    .sort((left, right) =>
      left.activeLeadCount - right.activeLeadCount
      || left.name.localeCompare(right.name)
      || left.id.localeCompare(right.id),
    )

  if (ranked[0]) ranked[0].recommended = true
  return ranked
}

async function rankByLoad(db: AssignmentDb, organizationId: string, users: Person[]) {
  if (users.length === 0) return []
  const loads = await db.lead.groupBy({
    by: ["assignedTo"],
    where: {
      organizationId,
      assignedTo: { in: users.map((user) => user.id) },
      status: { in: [...ACTIVE_LEAD_STATUSES] },
    },
    _count: { _all: true },
  })
  return rankSalesAssignees(users, loads)
}

/** The sellers a lead is offered to: working, not anonymized, marked available. */
const SELLER_WHERE = { isActive: true, isAvailable: true, anonymizedAt: null, ...workingAs("sales") }

export async function getSalesAssignmentCandidates(
  db: AssignmentDb,
  organizationId: string,
): Promise<SalesAssignmentCandidate[]> {
  const users = await db.user.findMany({
    where: { organizationId, ...SELLER_WHERE },
    select: { id: true, name: true, email: true },
  })
  return rankByLoad(db, organizationId, users)
}

export async function getLeadAssignmentOptions(
  db: AssignmentDb,
  organizationId: string,
  viewerRole: string,
): Promise<LeadAssignmentOptions> {
  const candidates = await getSalesAssignmentCandidates(db, organizationId)
  if (candidates.length > 0) return { candidates, standIns: [], promotable: [] }

  const staff = await db.user.findMany({
    // An outside reviewer is never an assignee and never a seller.
    where: { organizationId, isActive: true, anonymizedAt: null, role: { not: "reviewer" } },
    select: { id: true, name: true, email: true, role: true },
  })
  const standIns = await rankByLoad(db, organizationId, staff.filter((user) => roleWorksLeads(user.role)))
  // With several people to choose from nobody is «recommended»: the load of an administrator and
  // of a manager are not the same kind of number, so the person choosing decides.
  if (standIns.length > 1) for (const standIn of standIns) standIn.recommended = false
  const promotable = checkPermission(viewerRole as Role, "settings", "write")
    ? staff
        .filter((user) => !roleWorksLeads(user.role))
        .map((user) => ({ id: user.id, name: user.name || user.email, role: user.role }))
        .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id))
    : []
  return { candidates, standIns, promotable }
}

/**
 * The person a lead may be given to, or null. A seller always; anybody else only while the
 * organization has no seller to offer, and only if their role can work the lead — the same people
 * the dialog showed as stand-ins.
 */
export async function findLeadAssignee(
  db: AssignmentDb,
  organizationId: string,
  userId: string,
): Promise<{ id: string; name: string; email: string } | null> {
  const user = await db.user.findFirst({
    where: { id: userId, organizationId, isActive: true, anonymizedAt: null },
    select: { id: true, name: true, email: true, role: true },
  })
  if (!user) return null
  const person = { id: user.id, name: user.name, email: user.email }
  if (baseRoleOf(user.role) === "sales") return person
  if (!roleWorksLeads(user.role)) return null
  const sellers = await db.user.count({ where: { organizationId, ...SELLER_WHERE } })
  return sellers === 0 ? person : null
}
