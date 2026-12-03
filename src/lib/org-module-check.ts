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

export async function organizationHasModule(orgId: string, id: ModuleId): Promise<boolean> {
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { plan: true, addons: true, features: true, modules: true },
  })
  return orgFieldsHaveModule(org, id)
}
