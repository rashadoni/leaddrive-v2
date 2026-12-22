import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"

/** What the person may do in «Номенклатура»: change it, see purchase prices, load files (until card 023 — the settings right). */
export function rights(orgId: string, role: string) {
  const access = orgRoleAccess(orgId)
  return {
    mayWrite: checkPermission(role as Role, "warehouse", "write", access),
    // The viewer's wildcard would open purchase prices to anyone given that role, as in production (manufacturing/access.ts).
    seesCost: role !== "viewer" && checkPermission(role as Role, "procurement-costs", "read", access),
    mayLoad: checkPermission(role as Role, "warehouse", "write", access) && checkPermission(role as Role, "settings", "write", access),
  }
}
