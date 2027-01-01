import type { AuthResult } from "./api-auth"
import { checkPermission, PERMISSION_MODULE_TO_MODULE_ID, type Module } from "./permissions"
import { orgRoleAccess } from "./role-access-server"

/**
 * Which sections this person may read, for a screen that answers out of several modules at once (the home page, the
 * global search, the calendar). Such a path belongs to no single module, so no gate refuses it: each part has to be
 * asked about here. The same rule as the section's own list: the role (with the organization's own levels) and the
 * modules an admin hid from the person. Nobody signed in reads nothing.
 */
export function readerMay(session: AuthResult | null, scope: Module): boolean {
  if (!session) return false
  if (!checkPermission(session.role, scope, "read", orgRoleAccess(session.orgId))) return false
  return !(session.hiddenModules ?? []).includes(PERMISSION_MODULE_TO_MODULE_ID[scope] ?? scope)
}

const ACTIVITY_SECTIONS: Record<string, Module> = {
  deal: "deals", lead: "leads", ticket: "tickets", task: "tasks", contract: "contracts", invoice: "invoices",
  offer: "offers", quote: "offers", project: "projects", campaign: "campaigns", company: "companies", contact: "contacts",
}

/**
 * The timeline rows this person may read: not the ones written about a record of a section closed to them. A row about
 * no record at all stays (`notIn` alone would drop it: NULL is never «not in» a list).
 */
export function readableActivities(session: AuthResult | null): { OR?: Array<Record<string, unknown>> } {
  const closed = Object.entries(ACTIVITY_SECTIONS).filter(([, scope]) => !readerMay(session, scope)).map(([type]) => type)
  return closed.length === 0 ? {} : { OR: [{ relatedType: null }, { relatedType: { notIn: closed } }] }
}
