/**
 * Server side of an organization's role rights (role-access.ts): a per-process
 * copy of each organization's map, filled from the organization row that
 * auth() re-reads on every request and requireAuth reads before its gate, and
 * read by `checkPermission` for the tenant of the request.
 *
 * Imported for its side effect by auth.ts and api-auth.ts, so every server
 * bundle that checks a right has the getter registered.
 */
import { getRlsContext } from "./rls-context"
import {
  readOwnRoles, readRoleAccess, readRoleReach, registerRoleAccessGetter, type RecordReach, type RoleAccessMap, type RoleReachMap,
} from "./role-access"

interface OrgRoles { reach: RoleReachMap; names: Record<string, string> }
const cache = globalThis as unknown as { __ldRoleAccessByOrg?: Map<string, RoleAccessMap>; __ldRolesByOrg?: Map<string, OrgRoles> }
const byOrg: Map<string, RoleAccessMap> = cache.__ldRoleAccessByOrg ?? (cache.__ldRoleAccessByOrg = new Map())
const rolesByOrg: Map<string, OrgRoles> = cache.__ldRolesByOrg ?? (cache.__ldRolesByOrg = new Map())

/** Keep the organization's map as its row says now. */
export function rememberRoleAccess(orgId: string | null | undefined, settings: unknown): RoleAccessMap {
  const map = readRoleAccess(settings)
  if (orgId) {
    byOrg.set(orgId, map)
    rolesByOrg.set(orgId, {
      reach: readRoleReach(settings),
      names: Object.fromEntries(readOwnRoles(settings).map((role) => [role.id, role.name])),
    })
  }
  return map
}

/** The organization's map as last read, or null when this process has not read it yet. */
export function orgRoleAccess(orgId: string | null | undefined): RoleAccessMap | null {
  return orgId ? byOrg.get(orgId) ?? null : null
}

/** Whose records this role sees in this organization; an organization not read yet gives its own only. */
export function orgRoleReach(orgId: string | null | undefined, role: string): RecordReach {
  return (orgId ? rolesByOrg.get(orgId)?.reach[role] : undefined) ?? "own"
}

/** What the company called its own roles, for a screen that has only the id. */
export function orgRoleNames(orgId: string | null | undefined): Record<string, string> {
  return (orgId ? rolesByOrg.get(orgId)?.names : undefined) ?? {}
}

registerRoleAccessGetter(() => {
  try {
    return orgRoleAccess(getRlsContext()?.orgId)
  } catch {
    // No tenant storage to ask (a test double of rls-context): built-in rights.
    return null
  }
})
