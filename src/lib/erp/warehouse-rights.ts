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

/**
 * «Контрагенты» are the CRM's companies (ERP card 013): seeing them asks the companies' right as well, changing them
 * the companies' write; a new contact person is a new contact of the CRM.
 */
export function counterpartyRights(orgId: string, role: string) {
  const access = orgRoleAccess(orgId)
  return {
    mayRead: checkPermission(role as Role, "companies", "read", access),
    mayWrite: checkPermission(role as Role, "warehouse", "write", access) && checkPermission(role as Role, "companies", "write", access),
    mayAddContacts: checkPermission(role as Role, "contacts", "write", access),
  }
}
