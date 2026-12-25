import { GROUP_MODULE_IDS, hasModule, moduleRecordFromOrgFields, featureFlagsToArray, type ModuleId } from "@/lib/modules"
import { isTenantCapabilityEnabled } from "@/lib/tenant-capabilities"

/** The modules an administrator can keep from assistants, in the order of the menu. Apart from section-list.ts, so that the settings page does not load every route. */
export const MCP_MODULES = [...GROUP_MODULE_IDS, "personnel", "ai"] as const

/** Those of them this company has. */
export function companyModules(org: { plan: string | null; addons: unknown; features: unknown; modules: unknown }): string[] {
  const tenant = { plan: org.plan || "starter", addons: featureFlagsToArray(org.addons), modules: moduleRecordFromOrgFields(org) }
  return MCP_MODULES.filter((id) => {
    if (id === "personnel") return isTenantCapabilityEnabled(id, tenant)
    if (id === "mtm") return isTenantCapabilityEnabled("route-field", tenant) || hasModule(tenant, "mtm")
    return hasModule(tenant, id as ModuleId)
  })
}
