/**
 * Whether an organization has a module, read from its own row — for code that is not a route's auth: a job going
 * over every organization, or a route of one module that touches another's data (audit 2026-12-03, «договоры без
 * других модулей»: the monthly contract invoice and a payment share's invoice were made for an organization with
 * Contracts and no Finance, which could neither see nor send them).
 *
 * The same reading as the API gate (api-auth `loadOrgContext`): `features` and `modules` through
 * `moduleRecordFromOrgFields`, then `hasModule`. Not imported from api-auth on purpose — that module carries the
 * session machinery, which a job does not need and route tests stand in for.
 */
import { prisma } from "@/lib/prisma"
import { hasModule, moduleRecordFromOrgFields, type ModuleId } from "@/lib/modules"
import { effectiveHiddenModules } from "@/lib/user-module-access"

export interface OrgModuleFields {
  plan?: string | null
  addons?: unknown
  features?: unknown
  modules?: unknown
}

export function orgFieldsHaveModule(org: OrgModuleFields | null | undefined, id: ModuleId): boolean {
  if (!org) return false
  return hasModule(
    {
      plan: org.plan || "starter",
      addons: Array.isArray(org.addons) ? (org.addons as string[]) : [],
      modules: moduleRecordFromOrgFields({ features: org.features, modules: org.modules }),
    },
    id,
  )
}

/** Inside a transaction pass its `db`: a second connection asked for by each of several transactions at once is never given (2026-12-27). */
export async function organizationHasModule(orgId: string, id: ModuleId, db: Pick<typeof prisma, "organization"> = prisma): Promise<boolean> {
  const org = await db.organization.findUnique({
    where: { id: orgId },
    select: { plan: true, addons: true, features: true, modules: true },
  })
  return orgFieldsHaveModule(org, id)
}

/**
 * Whether a module is on for this reader: the organization has it and it is not hidden on their user card
 * (`effectiveHiddenModules`), as the API gate reads it. A superadmin works across organizations and is not masked.
 */
export async function readerHasModule(
  auth: { orgId: string; role: string; hiddenModules?: string[] },
  id: ModuleId,
): Promise<boolean> {
  if (auth.role === "superadmin") return true
  if ((effectiveHiddenModules(auth.role, auth.hiddenModules) as string[]).includes(id)) return false
  return organizationHasModule(auth.orgId, id)
}
