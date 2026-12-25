/** The profiles of «Склад» and «Бухгалтерия» as people hold them (ERP card 023, rules u1-A-87, u1-A-88). */
import { logAudit, prisma } from "@/lib/prisma"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { effectiveProfile, erpRights, profileOf, type ErpProfile } from "@/lib/erp/access"
import { orgRoleAccess } from "@/lib/role-access-server"
import { effectiveHiddenModules, normalizeHiddenModules } from "@/lib/user-module-access"

const SECTIONS = ["warehouse", "accounting"] as const

export interface AccessPerson {
  id: string
  name: string
  email: string
  profile: ErpProfile | null
  /** An administrator of the organization: the profile is theirs by the role and is not taken away here. */
  byRole: boolean
  /** Without a profile: the person reads one of the sections by the role. */
  readsByRole: boolean
}

interface Row { id: string; name: string | null; email: string; role: string; erpProfile: string | null; hiddenModules: string[]; isActive: boolean }
const PERSON = { id: true, name: true, email: true, role: true, erpProfile: true, hiddenModules: true, isActive: true } as const

const personOf = (orgId: string, row: Row): AccessPerson => {
  const profile = effectiveProfile(row.role, row.erpProfile)
  const hidden = effectiveHiddenModules(row.role, row.hiddenModules)
  const reads = erpRights({ role: row.role }, orgRoleAccess(orgId)).reads
  return {
    id: row.id, name: row.name || row.email, email: row.email, profile,
    byRole: row.role === "admin" || row.role === "superadmin",
    readsByRole: !profile && SECTIONS.some((one) => reads[one] && !hidden.includes(one)),
  }
}

/** Everyone who works in the organization: whoever has a profile first, then the rest by name. */
export async function readAccessPeople(orgId: string): Promise<AccessPerson[]> {
  const rows: Row[] = await prisma.user.findMany({
    where: { organizationId: orgId, isActive: true, platformSupport: false, role: { not: "reviewer" } }, select: PERSON,
  })
  const people = rows.map((row) => personOf(orgId, row))
  return people.sort((a, b) => Number(!a.profile) - Number(!b.profile) || a.name.localeCompare(b.name))
}

/**
 * Gives a person a profile, or takes it away. The profile opens the two sections itself: whoever holds one has them out
 * of the hidden modules, and its rights decide what is in the menu. Taken away — both are hidden again, as on a new card.
 */
export async function giveProfile(orgId: string, byUserId: string, userId: string, value: unknown): Promise<AccessPerson> {
  const profile = value === null ? null : profileOf(value)
  if (value !== null && !profile) throw new ErpRefusal("PROFILE_UNKNOWN", 400)
  const row: Row | null = await prisma.user.findFirst({ where: { id: userId, organizationId: orgId, isActive: true, platformSupport: false, role: { not: "reviewer" } }, select: PERSON })
  if (!row) throw new ErpRefusal("PERSON_NOT_FOUND", 404)
  if (row.role === "admin" || row.role === "superadmin") throw new ErpRefusal("PERSON_IS_ADMIN", 409)
  // Whoever gives the profiles does not take their own away by a slip: another administrator does.
  if (userId === byUserId) throw new ErpRefusal("OWN_PROFILE", 409)
  if (row.erpProfile === profile) return personOf(orgId, row)
  const others = normalizeHiddenModules(row.hiddenModules).filter((id) => !(SECTIONS as readonly string[]).includes(id))
  const hiddenModules = normalizeHiddenModules(profile ? others : [...others, ...SECTIONS])
  const saved = await prisma.user.updateMany({
    where: { id: userId, organizationId: orgId, erpProfile: row.erpProfile, role: row.role }, data: { erpProfile: profile, hiddenModules },
  })
  if (saved.count === 0) throw new ErpRefusal("CHANGED", 409)
  await logAudit(orgId, "update", "user", userId, row.name || row.email, {
    oldValue: { erpProfile: row.erpProfile }, newValue: { erpProfile: profile }, userId: byUserId,
  })
  return personOf(orgId, { ...row, erpProfile: profile, hiddenModules })
}
