import { baseRoleOf, isOwnRole } from "@/lib/role-ids"
import type { RoleAccessMap } from "@/lib/role-access"
import { effectiveHiddenModules, NEW_USER_HIDDEN_MODULES, type UserHideableId } from "@/lib/user-module-access"

/** The modules a ready role is the work of: given the role, a person sees them whatever their card hid before. */
const WORK_OF: Record<string, readonly UserHideableId[]> = {
  accountant: ["finance", "procurement", "warehouse", "accounting"],
  storekeeper: ["warehouse", "procurement"],
  procurement: ["procurement"],
  finance: ["finance"],
  hr: ["personnel"],
  marketing: ["marketing", "omnichannel"],
}

/** The modules a card starts with hidden, by the scopes that open them. */
const SCOPES_OF = (id: UserHideableId): readonly string[] => id === "procurement" ? ["procurement", "purchase-requests"] : [id]

/**
 * What giving a role changes on the person's card besides the role. Some rights are kept on the person, not on the
 * role: a module hidden on the card, and the HR grant (`mtmAttendanceAll`) every Personnel check reads. Without this a
 * new storekeeper would open the CRM and see no warehouse. The administrator can hide any of it again afterwards.
 */
export function grantsOfRole(input: { from: string | null; to: string; hiddenModules: unknown; roleAccess: RoleAccessMap }): {
  hiddenModules: UserHideableId[]
  mtmAttendanceAll?: boolean
} {
  const { from, to, roleAccess } = input
  const base = baseRoleOf(to)
  const opens = new Set<UserHideableId>(WORK_OF[base] ?? [])
  // A company's own role that says «Anbar: dəyişir» was made for the warehouse.
  if (isOwnRole(to)) {
    for (const id of NEW_USER_HIDDEN_MODULES) {
      if (SCOPES_OF(id).some((scope) => (roleAccess[to]?.[scope] ?? "none") !== "none")) opens.add(id)
    }
  }
  const hidden: string[] = effectiveHiddenModules(to, input.hiddenModules).filter((id) => !opens.has(id))
  // HR needs `mtm` rights for Personnel; the field routes themselves are not its work.
  if (base === "hr") hidden.push("mtm")
  const wasHr = baseRoleOf(from) === "hr"
  return {
    hiddenModules: effectiveHiddenModules(to, hidden),
    ...(base === "hr" ? { mtmAttendanceAll: true } : wasHr ? { mtmAttendanceAll: false } : {}),
  }
}
