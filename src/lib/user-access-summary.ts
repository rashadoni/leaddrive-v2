import { isNavItemRoleAllowed, navItems } from "./nav-items"
import { checkPermission, type Role } from "./permissions"
import type { RoleAccessMap } from "./role-access"
import { effectiveHiddenModules, type UserHideableId } from "./user-module-access"
import { effectiveSettingsSections } from "./settings-sections"

/**
 * What ONE person ends up with, once their role and their module ticks are put
 * together — the answer the user card shows while an admin is still choosing.
 *
 * The two settings live side by side and neither explains the other: the role
 * table says "Manager — full access to Deals", the ticks say "Deals hidden",
 * and until this existed the only way to learn the outcome was to sign in as
 * the person. Everything here is asked of the functions enforcement itself uses
 * (`checkPermission`, `effectiveHiddenModules`, `isNavItemRoleAllowed`), so the
 * card cannot promise something the server will refuse.
 */

export type AccessLevel = "full" | "edit" | "view" | "none"

/**
 * What the server lets a role do in one permission scope, as one of the four
 * levels the role table shows. A role the engine does not know (a custom one)
 * is denied everything, which is what "none" in every row says.
 */
export function enforcedAccessLevel(roleId: string, scope: string, overrides?: RoleAccessMap | null): AccessLevel {
  const can = (action: "read" | "write" | "delete") => checkPermission(roleId as Role, scope, action, overrides)
  if (can("delete")) return "full"
  if (can("write")) return "edit"
  if (can("read")) return "view"
  return "none"
}

/**
 * The permission scopes a hideable module is made of — the same scopes the role
 * table on /settings/roles lists, grouped the way the API gate groups them
 * (PERMISSION_MODULE_TO_MODULE_ID). One tick hides them all; the role decides
 * each separately, which is why a module's outcome can be "it varies".
 * lib-user-access-summary.test.ts fails if a scope is filed under a module the
 * gate does not put it in.
 */
export const HIDEABLE_MODULE_SCOPES: Record<UserHideableId, readonly string[]> = {
  crm: ["companies", "contacts", "projects"],
  boards: ["tasks"],
  // Meetings are a module of their own since 2026-11-10 — a salon buys the
  // booking section without any of Sales — so one tick hides the whole section
  // and nothing of Sales. The scope stays special-cased in checkPermission
  // (nobody deletes, a viewer has none).
  booking: ["bookings"],
  sales: ["deals", "leads", "offers"],
  contracts: ["contracts"],
  marketing: ["campaigns", "journeys", "segments", "events"],
  loyalty: ["loyalty"],
  omnichannel: ["inbox"],
  // The legal contour is admin-only (viewer reads) — its own row, so a manager's
  // «Sosial monitorinq» does not read as including the legal cases.
  social: ["social", "social-legal"],
  voip: ["voip"],
  support: ["tickets", "kb"],
  finance: ["invoices", "finance", "budgeting", "profitability", "pricing"],
  procurement: ["procurement", "purchase-requests", "procurement-costs"],
  manufacturing: ["manufacturing"],
  warehouse: ["warehouse"],
  accounting: ["accounting"],
  pos: ["pos"],
  approvals: ["signatures", "requests"],
  analytics: ["reports"],
  mtm: ["mtm"],
  health: ["health"],
  insurance: ["insurance"],
  "public-sector": ["public-sector"],
  media: ["media"],
  energy: ["energy-utilities"],
  "workforce-hrm": ["workforce"],
  personnel: ["mtm"],
}

export interface ModuleAccessOutcome {
  id: UserHideableId
  /**
   * `hidden` — an admin unticked it for this person; `mixed` — visible, and the
   * role treats its scopes differently (see `parts`); otherwise the one level
   * every scope shares.
   */
  outcome: AccessLevel | "hidden" | "mixed"
  /** Scopes grouped by level, strongest first. Filled only for `mixed`. */
  parts: { level: AccessLevel; scopes: string[] }[]
}

const LEVEL_ORDER: readonly AccessLevel[] = ["full", "edit", "view", "none"]

export function moduleAccessOutcome(
  role: string,
  hiddenModules: readonly string[],
  id: UserHideableId,
): ModuleAccessOutcome {
  if (effectiveHiddenModules(role, hiddenModules).includes(id)) {
    return { id, outcome: "hidden", parts: [] }
  }
  const scopes = HIDEABLE_MODULE_SCOPES[id]
  const parts = LEVEL_ORDER
    .map((level) => ({ level, scopes: scopes.filter((scope) => enforcedAccessLevel(role, scope) === level) }))
    .filter((part) => part.scopes.length > 0)
  return parts.length === 1
    ? { id, outcome: parts[0].level, parts: [] }
    : { id, outcome: "mixed", parts }
}

export interface SettingsAccessOutcome {
  /**
   * `full` — administers the organization; `view` — reads its configuration
   * and changes nothing; `personal` — only their own notification preferences,
   * plus whatever `pages` names.
   */
  outcome: "full" | "view" | "personal"
  /** `nav` message keys of the Settings pages a `personal` person also gets. */
  pages: string[]
}

/**
 * Settings as a whole cannot be hidden: the module carries currencies, custom
 * fields and workflows that every form reads. What a person gets there is the
 * role's doing, plus the sections an admin ticked for them
 * (lib/settings-sections.ts) — and, for the audit journal, whether anything was
 * hidden from them.
 */
export function settingsAccessOutcome(
  role: string,
  hiddenModules: readonly string[],
  settingsSections: readonly string[] = [],
): SettingsAccessOutcome {
  if (checkPermission(role as Role, "settings", "write")) return { outcome: "full", pages: [] }
  if (checkPermission(role as Role, "settings", "read")) return { outcome: "view", pages: [] }
  const granted = effectiveSettingsSections(role, settingsSections)
  const person = { plan: "", role, hiddenModules: effectiveHiddenModules(role, hiddenModules), settingsSections: granted }
  const pages = navItems
    .filter((item) => item.group === "Settings" && (item.permissionScope || item.allowedRoles))
    .filter((item) => isNavItemRoleAllowed(person, item))
    .map((item) => item.tKey)
  return { outcome: "personal", pages }
}

/** The roles an employee card can carry — mirrors VALID_MTM_AGENT_ROLES. */
export const FIELD_CARD_ROLES = ["ADMIN", "MANAGER", "SUPERVISOR", "AGENT"] as const
export type FieldCardRole = typeof FIELD_CARD_ROLES[number]

/**
 * The roles an admin hands out from the user card: the three the Agents form
 * offers, and ADMIN — "the whole organization" — which only this admin-only
 * screen grants.
 */
export const ASSIGNABLE_FIELD_CARD_ROLES = ["ADMIN", "MANAGER", "SUPERVISOR", "AGENT"] as const satisfies readonly FieldCardRole[]

/**
 * The field role a new card is offered with. A CRM manager is given the whole
 * organization (owner, 2026-10-03: "a manager must have the permission" — a
 * manager who was handed Route & Field and then refused by every list is not
 * what the admin meant); anyone else starts as an agent with their own work.
 */
export function defaultFieldCardRole(role: string): typeof ASSIGNABLE_FIELD_CARD_ROLES[number] {
  return role === "manager" ? "ADMIN" : "AGENT"
}

export type FieldAccessOutcome =
  /** A web admin acts over the whole organization and needs no card. */
  | { kind: "organization" }
  /** Whose clients, routes and visits the person sees comes from this card. */
  | { kind: "card"; role: FieldCardRole }
  /** No active card: the lists that show a team's work answer 403. */
  | { kind: "missing" }

/**
 * Route & Field has a third setting the role and the tick do not show: the
 * employee card. `resolveMtmRouteActor` gives a web admin the whole
 * organization; everyone else acts as the ACTIVE card linked to their login,
 * and without one about half of the module's API refuses them — a manager who
 * was given "Route & Field" opened Clients and read "Forbidden" (2026-10-03).
 * This says, for the card being edited, which of the three it will be.
 */
export function fieldAccessOutcome(role: string, card: { role: string } | null): FieldAccessOutcome {
  if (role === "admin" || role === "superadmin") return { kind: "organization" }
  const cardRole = FIELD_CARD_ROLES.find((candidate) => candidate === card?.role)
  return cardRole ? { kind: "card", role: cardRole } : { kind: "missing" }
}
