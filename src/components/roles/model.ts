import { EDITABLE_SCOPES, isEditableCell, type AccessLevel, type RecordReach, type ROLE_ICONS, type RoleAccessMap, type RoleReachMap } from "@/lib/role-access"
import type { RoleConfig } from "@/lib/org-roles"
import type { HiddenFact } from "@/lib/role-hidden-facts"
import { baseRoleOf } from "@/lib/role-ids"
import { enforcedAccessLevel } from "@/lib/user-access-summary"

export type Icon = (typeof ROLE_ICONS)[number]
export interface Person { id: string; name: string | null; email: string; role: string; isActive: boolean }

/** What the server holds (GET /api/v1/settings/roles). */
export interface Board {
  roles: RoleConfig[]
  people: Person[]
  roleAccess: RoleAccessMap
  roleReach: RoleReachMap
  hidden: Record<string, HiddenFact[]>
  sharingRules: number
}

/** What the administrator has pressed and not saved yet: only what differs from the board. It is the body of the PUT. */
export interface Draft {
  access: Record<string, Record<string, AccessLevel>>
  reach: Record<string, RecordReach>
  hidden: Record<string, Partial<Record<HiddenFact, boolean>>>
  own: Record<string, { name: string; icon: Icon }>
}
export const NO_DRAFT: Draft = { access: {}, reach: {}, hidden: {}, own: {} }

export const LEVELS: readonly AccessLevel[] = ["none", "view", "edit", "full"]
const WEIGHT: Record<AccessLevel, number> = { none: 0, view: 1, edit: 2, full: 3 }

/** One block of the screen: a tick of the user card and the sections behind it. */
export interface Group { id: string; label: string; picture: string; scopes: readonly string[] }

export const savedLevel = (board: Board, role: string, scope: string) => enforcedAccessLevel(role, scope, board.roleAccess)
export const levelOf = (board: Board, draft: Draft, role: string, scope: string): AccessLevel =>
  draft.access[role]?.[scope] ?? savedLevel(board, role, scope)
/** The administrator sees everything, the manager too; everybody else — as set, their own by default. */
export const reachOf = (board: Board, draft: Draft, role: string): RecordReach =>
  role === "admin" || role === "manager" ? "all" : draft.reach[role] ?? board.roleReach[role] ?? "own"
export const hides = (board: Board, draft: Draft, role: string, fact: HiddenFact): boolean =>
  draft.hidden[role]?.[fact] ?? board.hidden[role]?.includes(fact) ?? false

/** Put a value in, or take it out when it is what the server already holds. */
function put<T>(part: Record<string, Partial<Record<string, T>>>, role: string, key: string, value: T, saved: T) {
  const row = { ...part[role] }
  if (value === saved) delete row[key]
  else row[key] = value
  const next = { ...part, [role]: row }
  if (Object.keys(row).length === 0) delete next[role]
  return next
}

export function setLevels(board: Board, draft: Draft, role: string, scopes: readonly string[], level: AccessLevel): Draft {
  let access = draft.access
  for (const scope of scopes) {
    if (isEditableCell(role, scope)) access = put(access, role, scope, level, savedLevel(board, role, scope)) as Draft["access"]
  }
  return { ...draft, access }
}
export function setReach(board: Board, draft: Draft, role: string, reach: RecordReach): Draft {
  const next = { ...draft.reach, [role]: reach }
  if (reach === (board.roleReach[role] ?? "own")) delete next[role]
  return { ...draft, reach: next }
}
export const setHidden = (board: Board, draft: Draft, role: string, fact: HiddenFact, hide: boolean): Draft =>
  ({ ...draft, hidden: put(draft.hidden, role, fact, hide, board.hidden[role]?.includes(fact) ?? false) as Draft["hidden"] })

export const countChanges = (draft: Draft): number =>
  [draft.access, draft.hidden].reduce((sum, part) => sum + Object.values(part).reduce((n, row) => n + Object.keys(row).length, 0), 0)
  + Object.keys(draft.reach).length + Object.keys(draft.own).length

/** The strongest thing a role may do in a block: what its menu entry leads to. */
export const topLevel = (board: Board, draft: Draft, role: string, group: Group): AccessLevel =>
  group.scopes.map((scope) => levelOf(board, draft, role, scope)).reduce((a, b) => (WEIGHT[b] > WEIGHT[a] ? b : a), "none" as AccessLevel)

export const nextLevel = (level: AccessLevel): AccessLevel => LEVELS[(LEVELS.indexOf(level) + 1) % LEVELS.length]!

/** Why a section cannot be set here, as a message key; null — it can. */
export function whyLocked(role: string, scope: string, group: string): string | null {
  if (role === "admin") return "admin"
  if (isEditableCell(role, scope)) return null
  if (group === "personnel") return baseRoleOf(role) === "hr" ? "hrRuns" : "personnel"
  if (scope === "warehouse" || scope === "accounting") return "profile"
  if (scope === "mtm") return "field"
  return "fixed"
}

/** What a new role may be made of. A level not named is «none»: a cashier opens the till, not the seller's deals. */
export interface Template { id: string; icon: Icon; like: string | null; levels: Partial<Record<AccessLevel, readonly string[]>>; reach: RecordReach }
const EVERYBODY = ["tasks", "signatures", "requests"]
export const TEMPLATES: readonly Template[] = [
  { id: "cashier", icon: "till", like: "sales", levels: { edit: ["pos", ...EVERYBODY], view: ["contacts", "loyalty"] }, reach: "own" },
  { id: "lawyer", icon: "law", like: null, levels: { full: ["contracts"], edit: EVERYBODY, view: ["companies", "contacts", "deals"] }, reach: "all" },
  { id: "logistics", icon: "truck", like: null, levels: { edit: ["warehouse", "procurement", "purchase-requests", ...EVERYBODY], view: ["companies"] }, reach: "own" },
  { id: "analyst", icon: "chart", like: null, levels: { edit: EVERYBODY, view: ["companies", "deals", "leads", "offers", "invoices", "campaigns", "reports"] }, reach: "all" },
  { id: "trainee", icon: "student", like: null, levels: { edit: EVERYBODY, view: ["companies", "contacts"] }, reach: "own" },
  { id: "blank", icon: "star", like: null, levels: {}, reach: "own" },
]
/** Every section by name: what the template does not mention is closed, whatever the role it grew from could do. */
export function levelsOfTemplate(template: Template): Record<string, AccessLevel> {
  const named = Object.entries(template.levels).flatMap(([level, scopes]) => scopes.map((scope) => [scope, level as AccessLevel] as const))
  return { ...Object.fromEntries([...EDITABLE_SCOPES].map((scope) => [scope, "none" as const])), ...Object.fromEntries(named) }
}
