/**
 * Whose client a company is — LeadDrive's or StaffDrive's (owner, 2026-12-26: «Пометка сама»). Nobody sets it: a
 * company that has Personnel and no other module, or that registered from staffdrive.app, is StaffDrive's; the rest
 * are LeadDrive's. It is read from what the company has today, so switching on sales makes a client who bought
 * Personnel alone LeadDrive's — unless they came from StaffDrive's own site.
 */
import { GROUP_MODULE_IDS } from "@/lib/modules"
import { readTenantModules, type TenantModuleFields } from "@/lib/tenant-module-access"
import { CAME_FROM_SETTING, readCameFrom } from "@/lib/came-from"

export type ProductLine = "leaddrive" | "staffdrive"
export const PRODUCT_LINE_NAME: Record<ProductLine, string> = { leaddrive: "LeadDrive", staffdrive: "StaffDrive" }

export function productLineOf(organization: TenantModuleFields & { settings?: unknown }): ProductLine {
  const settings = organization.settings
  if (settings && typeof settings === "object" && !Array.isArray(settings)
    && readCameFrom((settings as Record<string, unknown>)[CAME_FROM_SETTING]) === "staffdrive") return "staffdrive"
  const { features, capabilities } = readTenantModules(organization)
  const others = GROUP_MODULE_IDS.some((id) => id !== "settings" && features.includes(id)) || capabilities["route-field"] === true
  return capabilities.personnel === true && !others ? "staffdrive" : "leaddrive"
}
