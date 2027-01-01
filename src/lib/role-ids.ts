/**
 * The ids a role goes by (owner, 2027-01-01: «надо больше ролей… и матрикс, который можно редактировать»). Imports
 * nothing: the sign-in, the proxy and the browser read it.
 *
 * A company's own role is `<base>~<8 signs>`: the id itself says which built-in role it grew from, so no reader has to
 * look anything up. It is a role of its own everywhere a role is compared by name: a place that knows only
 * `admin`/`manager` does not take it for one, however it was made. Its rights are the base's, with the organization's
 * levels on top (role-access.ts); `own` is the base of a role that starts with nothing.
 *
 * `admin`, `superadmin` and `reviewer` are never a base: `admin~…` is no role at all, and is refused everything.
 */
export const EDITABLE_ROLES = [
  "manager", "sales", "support", "ticketing", "finance", "accountant", "procurement", "storekeeper", "hr", "marketing", "viewer",
] as const
export type EditableRole = (typeof EDITABLE_ROLES)[number]

export const EMPTY_BASE = "own"
const BASES: ReadonlySet<string> = new Set([...EDITABLE_ROLES, EMPTY_BASE])
const OWN_ROLE = /^([a-z]+)~[a-z0-9]{8}$/

/** The built-in role an id grew from; any other id is its own base. */
export function baseRoleOf(role: string | null | undefined): string {
  const base = OWN_ROLE.exec(role ?? "")?.[1]
  return base && BASES.has(base) ? base : role ?? ""
}

export const isOwnRole = (role: string | null | undefined): boolean => baseRoleOf(role) !== (role ?? "")

/** A working person's role: a built-in one or the company's own. Not the platform's administrator, not an outside reviewer. */
export const isStaffRole = (role: string | null | undefined): boolean =>
  role === "admin" || (EDITABLE_ROLES as readonly string[]).includes(role ?? "") || isOwnRole(role)

/** `where` for people who work as this built-in role, under its own name or a company's role grown from it. */
export const workingAs = (...roles: string[]) => ({
  OR: [{ role: { in: roles } }, ...roles.filter((role) => BASES.has(role)).map((role) => ({ role: { startsWith: `${role}~` } }))],
})
