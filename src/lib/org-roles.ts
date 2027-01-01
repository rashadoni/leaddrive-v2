import { readOwnRoles } from "./role-access"
import { EDITABLE_ROLES } from "./role-ids"

/** One role as the role list of an organization gives it. `isSystem`: one of the program's own, it cannot be deleted. */
export interface RoleConfig {
  id: string
  name: string
  color: string
  icon?: string
  isSystem: boolean
}

/**
 * The program's ready roles, in the order every list shows them. The name is the English one; screens say it in the
 * reader's language (`settings.role_<id>`). `ticketing` is intentionally narrower than `support`: it can work tickets
 * and ticket-scoped call recordings, but it has no Inbox or global VoIP access.
 */
const NAMES: Record<(typeof EDITABLE_ROLES)[number], [string, string]> = {
  manager: ["Manager", "blue"], sales: ["Sales", "emerald"], support: ["Support", "cyan"], ticketing: ["Ticketing agent", "orange"],
  finance: ["Finance", "violet"], accountant: ["Accountant", "violet"], procurement: ["Procurement", "amber"],
  storekeeper: ["Storekeeper", "amber"], hr: ["HR", "pink"], marketing: ["Marketing", "pink"], viewer: ["Viewer", "gray"],
}
export const DEFAULT_ROLES: RoleConfig[] = [
  { id: "admin", name: "Admin", color: "red", isSystem: true },
  ...EDITABLE_ROLES.map((id) => ({ id, name: NAMES[id][0], color: NAMES[id][1], isSystem: true })),
]

/** Every role of this organization: the ready ones, then those it made itself. */
export const rolesOfOrganization = (settings: unknown): RoleConfig[] => [
  ...DEFAULT_ROLES,
  ...readOwnRoles(settings).map((role) => ({ ...role, color: "slate", isSystem: false })),
]

/**
 * Role ids that may be given to a person of an organization, before its own roles. `superadmin` is the platform's and
 * is never here: a company's administrator must not be able to make one.
 */
export function getAssignableRoleIds(): Set<string> {
  return new Set([...DEFAULT_ROLES.map((role) => role.id), "reviewer"])
}

/** May this role be given to somebody of the organization with these settings. */
export const roleMayBeGiven = (role: string, settings: unknown): boolean =>
  getAssignableRoleIds().has(role) || readOwnRoles(settings).some((own) => own.id === role)
