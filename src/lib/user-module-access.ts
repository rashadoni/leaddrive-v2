import { hasModule, type GroupModuleId, type ModuleId } from "./modules"

// modules.ts BOARDS_MODULE_ID, spelled out: several suites mock "./modules" with
// a fixed export list, and this file is imported by the auth layer they test.
const BOARDS_MODULE_ID = "boards" satisfies GroupModuleId
const BOOKING_MODULE_ID = "booking" satisfies GroupModuleId
import { isTenantCapabilityEnabled, type FieldTenantCapabilityId } from "./tenant-capabilities"

/**
 * Per-user module visibility: an admin can hide whole group-modules from one
 * person ("the pharmacy rep sees Route & Field and nothing else") without
 * turning them off for the tenant.
 *
 * It is a DENY list on the user row (`User.hiddenModules`) and it only ever
 * narrows. The tenant's own toggles stay the ceiling, the role matrix in
 * permissions.ts still decides read/write inside a visible module, and an empty
 * list is exactly the pre-existing behaviour — so a user nobody has restricted
 * goes through none of this.
 *
 * Deny rather than allow because Postgres arrays cannot be null: an allow list
 * would have to read "empty" as either "everything" (then unticking every box
 * silently grants it all) or "nothing" (then every existing user is locked out
 * on deploy).
 *
 * Pure data and functions on purpose (modules.ts and tenant-capabilities.ts are
 * too) — the Edge proxy, the Auth callbacks and client components all read it.
 */

/**
 * What an admin can hide: the sidebar's group-modules, plus Workforce HRM.
 *
 * HRM is the one entry that is not a group-module. It is a tenant capability
 * that used to travel inside `mtm` and is now sold apart from routes, with its
 * own sidebar group — so "hide Route & Field but keep the timesheet" has to be
 * expressible, and one `mtm` checkbox could not say it. Route & Field itself
 * keeps the `mtm` id: that is the toggle the superadmin's tenant editor shows.
 */
export const WORKFORCE_HIDEABLE_ID = "workforce-hrm"
/**
 * Personnel («Kadr uçotu») has its own tick (owner, 2026-11-21: HR are not
 * agents and must not need an employee card). Hiding Route & Field no longer
 * hides it; the migration 20261224090000_user_hidden_personnel gave everyone
 * who had `mtm` hidden this tick too, so nobody gained anything.
 */
export const PERSONNEL_HIDEABLE_ID = "personnel"
export type UserHideableId = GroupModuleId | typeof WORKFORCE_HIDEABLE_ID | typeof PERSONNEL_HIDEABLE_ID

/**
 * `settings` is deliberately not hideable. Its scope is not only the settings
 * pages: currencies, custom fields and workflows resolve to it too
 * (LEGACY_MODULE_MAP), and every deal/contact form reads those. Hiding it would
 * break the forms of the modules that were left visible. What a non-admin may
 * do in Settings is already the role matrix's job.
 */
// Spelled out rather than derived from GROUP_MODULE_IDS: the auth layer reads
// this file on every request, and a derived list would make it evaluate
// modules.ts data at import time. lib-user-module-access.test.ts fails if the
// two ever disagree, so a new group-module cannot be forgotten here.
const HIDEABLE_GROUP_IDS = [
  "crm", "sales", "contracts", "marketing", "loyalty", "omnichannel", "social",
  "voip", "support", "finance", "approvals", "procurement", "manufacturing",
  "warehouse", "accounting", "pos",
  "analytics", "mtm", "health", "insurance", "public-sector", "media",
  "energy",
] as const satisfies readonly GroupModuleId[]

/** Every group-module the mask pins: the hideable ones and `settings`. */
const MASKED_GROUP_IDS: readonly GroupModuleId[] = [...HIDEABLE_GROUP_IDS, "settings"]

/**
 * Boards sit right after CRM: they used to be part of the CRM tick and are the
 * one thing a person can now keep without it (owner, 2026-11-06 — the Zeytun
 * marketing team works on a board and needs nothing else). Hiding CRM no longer
 * hides the boards; the migration 20261128090000_user_hidden_boards gave every
 * person who had CRM hidden the boards tick too, so nobody gained anything.
 */
export const USER_HIDEABLE_MODULE_IDS: readonly UserHideableId[] = [
  "crm",
  BOARDS_MODULE_ID,
  BOOKING_MODULE_ID,
  ...HIDEABLE_GROUP_IDS.filter((id) => id !== "crm"),
  WORKFORCE_HIDEABLE_ID,
  PERSONNEL_HIDEABLE_ID,
]

const HIDEABLE = new Set<string>(USER_HIDEABLE_MODULE_IDS)

/**
 * What a new person's card starts with hidden: Təchizat (procurement) is given
 * to a person, not to everyone (owner, 2026-12-07: «Təchizat должен быть скрыт
 * для всех; если кому-то я не добавляю — ему не должно показываться»). The admin
 * ticks it on the card for whoever buys. Every other module starts shown, as
 * before.
 *
 * At Zeytun it had reached 13 people nobody gave it to: their cards were set up
 * before the company had Təchizat, with everything but their own area hidden,
 * and a deny list cannot hide what did not exist yet. The migration
 * 20270127090000_user_hidden_procurement hid it from every restricted card.
 *
 * İstehsal (manufacturing) starts the same way: it is the workshop's, and the admin ticks it for
 * the people who work there (20270210090100_user_hidden_manufacturing). So do Anbar (warehouse) and Mühasibat uçotu
 * (accounting): the storekeeper's and the accountant's (20270301090100_user_hidden_erp_modules). And Kassa (pos): the
 * cashier's (20270307090100_user_hidden_pos).
 */
export const NEW_USER_HIDDEN_MODULES: readonly UserHideableId[] = ["procurement", "manufacturing", "warehouse", "accounting", "pos"]

/**
 * Admins are never restricted: the mask is something an admin sets, and an
 * admin who could hide modules from another admin (or from themselves) could
 * leave the tenant with nobody able to reach what was hidden. Superadmin
 * bypasses every module gate already.
 */
export function roleIgnoresModuleMask(role: string | null | undefined): boolean {
  return role === "admin" || role === "superadmin"
}

/** Anything that is not a known, hideable group-module id is dropped. */
export function normalizeHiddenModules(value: unknown): UserHideableId[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry === "string" && HIDEABLE.has(entry)) seen.add(entry)
  }
  return USER_HIDEABLE_MODULE_IDS.filter((id) => seen.has(id))
}

/**
 * Strict form for the write API: `null` when the input names anything that is
 * not hideable, so a typo is a 400 rather than a restriction that silently did
 * not apply. Always empty for an exempt role — storing a list an admin row
 * ignores would spring to life the day the person is demoted.
 */
export function parseHiddenModulesInput(role: string, value: readonly string[]): UserHideableId[] | null {
  if (value.some((entry) => !HIDEABLE.has(entry))) return null
  return effectiveHiddenModules(role, value)
}

/** The list that actually applies to this person — empty for exempt roles. */
export function effectiveHiddenModules(role: string | null | undefined, value: unknown): UserHideableId[] {
  return roleIgnoresModuleMask(role) ? [] : normalizeHiddenModules(value)
}

/**
 * Whether this person can open the module: an administrator always, anyone
 * else unless the module is hidden in their user card. A section's own list of
 * people (the boards' teams, Route & Field's access) shows only them (owner,
 * 2026-12-02: «показаны другие пользователи, которые не имеют отношение к
 * модулю доски… такое же в Route and Field — надо их ограничить»).
 */
export function userOpensModule(person: { role?: string | null; hiddenModules?: unknown }, id: UserHideableId): boolean {
  return !effectiveHiddenModules(person.role, person.hiddenModules).includes(id)
}

/**
 * The module a people list serves, as its caller names it (`?module=` on /api/v1/users and
 * /api/v1/users/assignable): a hideable id, or null — the whole organization, as before — for
 * anything else. A section's pickers offer only the people who can open it (owner, 2026-12-10:
 * «если кому-то не добавлено доски — не должен быть виден там; это касается и других модулей»).
 */
export function peopleListModule(value: string | null | undefined): UserHideableId | null {
  return value && HIDEABLE.has(value) ? (value as UserHideableId) : null
}

/**
 * The inbox numbers and pages hidden from this person (`User.hiddenChannelConfigIds`, enforced by
 * lib/inbox/channel-access). Same rule as the module mask: never for an admin.
 */
export function effectiveHiddenChannels(role: string | null | undefined, value: unknown): string[] {
  if (roleIgnoresModuleMask(role) || !Array.isArray(value)) return []
  return value.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64).slice(0, 200)
}

/** The hideable entry that owns a field capability. */
export function hideableIdForFieldCapability(capability: FieldTenantCapabilityId): UserHideableId {
  if (capability === "workforce-hrm") return WORKFORCE_HIDEABLE_ID
  return capability === "personnel" ? PERSONNEL_HIDEABLE_ID : "mtm"
}

/**
 * The hideable entry that owns an API gate module (a permission scope already
 * bridged through PERMISSION_MODULE_TO_MODULE_ID). `workforce` is the one scope
 * that is capability-gated rather than mapped to a group-module.
 */
export function hideableIdForGateModule(gateModule: string): string {
  return gateModule === "workforce" ? WORKFORCE_HIDEABLE_ID : gateModule
}

interface OrgModuleFields {
  plan: string
  addons?: string[]
  modules?: Record<string, boolean>
}

/**
 * Which hideable entries this tenant actually has — the list an admin is
 * offered. Route & Field counts as present through either its capability key or
 * the historical `mtm` grant, the same dual-read the navigation uses.
 */
export function tenantHideableModules(org: OrgModuleFields): UserHideableId[] {
  return USER_HIDEABLE_MODULE_IDS.filter((id) => {
    if (id === "mtm") return isTenantCapabilityEnabled("route-field", org) || hasModule(org, "mtm")
    if (id === WORKFORCE_HIDEABLE_ID) return isTenantCapabilityEnabled("workforce-hrm", org)
    if (id === PERSONNEL_HIDEABLE_ID) return isTenantCapabilityEnabled("personnel", org)
    return hasModule(org, id as ModuleId) // boards: follows crm
  })
}

/**
 * The tenant's module record as this user should see it.
 *
 * Every group-module is written out as an explicit boolean rather than only
 * flipping the hidden ones to `false`. A lone `false` would not be enough, and
 * could do harm: on a legacy-shaped record, writing `crm: false` flips
 * `hasModule`'s legacy expansion off (crm is a new-vocabulary marker) and would
 * silently take away modules the admin never touched. Resolving each group
 * through `hasModule` first and pinning the answer keeps every other module
 * exactly as it was, and the explicit `false` beats an addon grant.
 *
 * The two field capabilities are resolved BEFORE the groups are pinned, for the
 * same reason: both dual-read the historical `mtm` grant, so pinning `mtm` to
 * false would take Workforce HRM away from someone who was only meant to lose
 * the routes. A capability that survives the mask but was living on that legacy
 * grant gets its own key written; one that is hidden gets an explicit `false`,
 * which the capability resolver treats as off whatever else is set.
 *
 * Other non-group keys (addon flags, entitlements, feature flags) pass through
 * untouched.
 */
export function applyUserModuleMask(
  org: OrgModuleFields,
  hidden: readonly string[],
): Record<string, boolean> | undefined {
  if (hidden.length === 0) return org.modules
  const hiddenSet = new Set(hidden)
  const capabilities = (["route-field", "workforce-hrm", "personnel"] as const).map((capability) => ({
    capability,
    enabled: isTenantCapabilityEnabled(capability, org),
    hidden: hiddenSet.has(hideableIdForFieldCapability(capability)),
  }))

  const result: Record<string, boolean> = { ...(org.modules ?? {}) }
  // Boards first and always explicit: left implicit they would follow the
  // pinned `crm` below, and hiding CRM would take them away too.
  result[BOARDS_MODULE_ID] = !hiddenSet.has(BOARDS_MODULE_ID) && hasModule(org, BOARDS_MODULE_ID)
  // Booking for the same reason: left implicit it would follow the pinned
  // module below, and a salon that only has bookings would lose them.
  result[BOOKING_MODULE_ID] = !hiddenSet.has(BOOKING_MODULE_ID) && hasModule(org, BOOKING_MODULE_ID)
  for (const id of MASKED_GROUP_IDS) {
    result[id] = !hiddenSet.has(id) && hasModule(org, id)
  }
  for (const { capability, enabled, hidden: capabilityHidden } of capabilities) {
    if (!enabled) continue
    result[capability] = !capabilityHidden
  }
  return result
}

/**
 * The module context for surfaces that answer ONE PERSON out of several modules
 * at once — the assistants and their tools. Takes the tenant's context (from
 * `getOrgModuleContext`) and returns it with the modules an admin hid from the
 * caller switched off, so what the assistant may read for this request cannot
 * be wider than what the person's own menu shows.
 *
 * Org-level decisions (who gets a notification, whether a channel may send)
 * keep the unmasked context: one person's restriction must not change what the
 * organization does.
 */
export function moduleContextForUser<T extends OrgModuleFields & { modules: Record<string, boolean> }>(
  org: T,
  auth: { hiddenModules?: readonly string[] },
): T {
  const hidden = auth.hiddenModules ?? []
  if (hidden.length === 0) return org
  return { ...org, modules: applyUserModuleMask(org, hidden) ?? org.modules }
}

/**
 * API namespaces that the proxy's tenant module gate does not cover, mapped to
 * the hideable entry that owns them. That gate only looks at `/api/v1/*` paths
 * whose scope bridges to a group-module, which leaves out the finance APIs
 * living outside `/api/v1` and the capability-gated Workforce namespace (most
 * of whose routes authenticate through a session wrapper, not requireAuth).
 * The per-user check has to name them, or "hidden" would mean "hidden from the
 * menu" for these.
 */
const UNGATED_API_PREFIXES: ReadonlyArray<readonly [string, UserHideableId]> = [
  ["/api/v1/workforce", WORKFORCE_HIDEABLE_ID],
  ["/api/finance", "finance"],
  ["/api/budgeting", "finance"],
  ["/api/cost-model", "finance"],
]

export function hideableIdForUngatedApiPath(pathname: string): UserHideableId | null {
  for (const [prefix, id] of UNGATED_API_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return id
  }
  return null
}
