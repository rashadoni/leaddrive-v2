/**
 * What a field agent may and may not do — every function in one list.
 *
 * Before this file the answer lived in four tenant switches hidden among the
 * general MTM settings, two checkboxes on the employee card and some two
 * hundred inline `actor.role === "AGENT"` checks. An owner asked by a client
 * "can my agents do X?" had nowhere to look, and the matrix on
 * /settings/roles he did look at is not read by any permission check.
 *
 * The rule that keeps this list from becoming a second decorative matrix:
 *   - a `switch` row is nothing but a tenant MTM setting that the API already
 *     reads at the place it refuses the agent. The matrix shows and edits that
 *     setting; it stores nothing of its own;
 *   - an `always` / `never` row states what the server does today and cannot be
 *     changed here. `agent-permission-facts.test.ts` pins each one to the guard
 *     in the route it describes, so the row cannot outlive the behaviour;
 *   - a `perAgent` row is decided on each employee card and only counted here.
 *
 * Pure data and pure functions: this file is imported by the settings page in
 * the browser as well as by the API.
 */

export const AGENT_PERMISSION_GROUPS = ["workday", "routes", "visits", "clients", "tasks", "team"] as const
export type AgentPermissionGroup = typeof AGENT_PERMISSION_GROUPS[number]

/** Where the agent meets the function. Stated only for rows a tenant can switch. */
export type AgentPermissionSurface = "app" | "web"

/** Tenant MTM settings that are agent permissions. All are booleans. */
export const AGENT_PERMISSION_SETTING_KEYS = [
  "teamScheduleVisibilityEnabled",
  "taskSelfCreate",
  "taskSelfRecurring",
  "agentContactCreateRequests",
  "agentContactChangeRequests",
  "agentCustomerCreateRequests",
  "agentCustomerLocationRequests",
  "agentCheckInOutsideZone",
] as const
export type AgentPermissionSettingKey = typeof AGENT_PERMISSION_SETTING_KEYS[number]
export type AgentPermissionSettings = Record<AgentPermissionSettingKey, boolean>

/**
 * The switches this matrix introduced. Only an administrator changes them —
 * the three older ones keep the rule they always had (the settings page lets a
 * CRM manager change them too).
 *
 * `agentCheckInOutsideZone` is deliberately not here: it sits beside the zone
 * radius on the settings page, and whoever may set that radius — which lifts
 * the zone just as well when set wide enough — may lift the zone outright.
 *
 * Nor are the Attendance switches (`attendanceEnabled`,
 * `attendanceBranchQrEnabled`) since 2026-10-20: no row of this list reads
 * them, because a field agent is outside HR accounting. They stay
 * administrator-only all the same — the settings API refuses a manager's
 * change of either with 403 before anything is written.
 */
export const AGENT_PERMISSION_ADMIN_ONLY_KEYS = [
  "agentContactCreateRequests",
  "agentContactChangeRequests",
  "agentCustomerCreateRequests",
  "agentCustomerLocationRequests",
] as const satisfies readonly AgentPermissionSettingKey[]

/** A grant that lives on the employee card (`MtmAgent`). */
export const AGENT_CARD_FLAGS = ["canPlanOwnRoutes", "canSelfPublishRoutes", "canUsePlanograms", "canTakeOrders"] as const
export type AgentCardFlag = typeof AGENT_CARD_FLAGS[number]
export type AgentCardGrants = Partial<Record<AgentCardFlag, boolean | null>>
/** Given to every agent until taken away; the others are off until given. */
const ON_UNLESS_TAKEN: ReadonlySet<AgentCardFlag> = new Set(["canPlanOwnRoutes", "canUsePlanograms"])
export const agentCardGrants = (card: AgentCardGrants, flag: AgentCardFlag): boolean =>
  ON_UNLESS_TAKEN.has(flag) ? card[flag] !== false : card[flag] === true

type RowBase = { id: string; group: AgentPermissionGroup }
export type AgentPermissionRow = RowBase & (
  | { kind: "always" }
  | { kind: "never" }
  | { kind: "perAgent"; cardFlag: AgentCardFlag }
  | {
    kind: "switch"
    setting: AgentPermissionSettingKey
    surfaces: readonly AgentPermissionSurface[]
    /** Another switch that must be on for this one to mean anything. */
    requires?: AgentPermissionSettingKey
  }
)

export const AGENT_PERMISSION_ROWS = [
  // --- Working day and location
  { id: "workdayOwn", group: "workday", kind: "always" },
  // The same day only; yesterday changes through a time-correction request.
  { id: "workdayReturn", group: "workday", kind: "always" },
  // HR attendance — day marks, location consent, phone approval, branch QR and
  // own requests — is for the employees HR keeps, and a field agent is outside
  // HR accounting (owner, 2026-10-14 for the day; 2026-10-20: «у полевого
  // агента всё кадровое убрать совсем»). These rows rode the Attendance switch
  // until then; the server refuses an agent whatever it says (see
  // requireAttendanceSelf), so a switch here would change nothing. The stored
  // switches stay: they turn the feature on for office employees.
  { id: "attendanceWorkday", group: "workday", kind: "never" },
  { id: "attendanceLocation", group: "workday", kind: "never" },
  { id: "attendanceBranchQr", group: "workday", kind: "never" },
  { id: "attendanceInstallation", group: "workday", kind: "never" },
  { id: "attendanceRequests", group: "workday", kind: "never" },
  { id: "locationShare", group: "workday", kind: "always" },
  { id: "locationHistoryOwn", group: "workday", kind: "always" },
  { id: "locationTeam", group: "workday", kind: "never" },

  // --- Routes
  { id: "routeViewOwn", group: "routes", kind: "always" },
  { id: "routePlanOwn", group: "routes", kind: "perAgent", cardFlag: "canPlanOwnRoutes" },
  // One tick on the agent's card and nothing above it: the organization-wide
  // switch that also had to be on was removed on 2026-10-06 (owner: «что за
  // включение компании, зачем усложняешь»). See canPublishMtmRoute.
  { id: "routeSelfPublish", group: "routes", kind: "perAgent", cardFlag: "canSelfPublishRoutes" },
  { id: "routeChangeRequest", group: "routes", kind: "always" },
  { id: "routeManageOthers", group: "routes", kind: "never" },
  {
    id: "teamSchedule", group: "routes", kind: "switch", setting: "teamScheduleVisibilityEnabled",
    surfaces: ["app", "web"],
  },

  // --- Visits
  { id: "visitExecute", group: "visits", kind: "always" },
  // Off unless the organization says otherwise: a check-in is refused outside
  // the customer's zone. On, it is accepted and left for a manager to review.
  {
    id: "checkInOutsideZone", group: "visits", kind: "switch", setting: "agentCheckInOutsideZone",
    surfaces: ["app"],
  },
  { id: "visitPhotos", group: "visits", kind: "always" },
  // «Planoqram» and «Sifariş» on the agent's card (owner, 2026-12-14: «активно
  // выборочно, не для всех агентов»). Each also needs its section: the
  // organization's `planogramsEnabled`, and the orders section it bought.
  { id: "planogramOwnShelf", group: "visits", kind: "perAgent", cardFlag: "canUsePlanograms" },
  // «Merçendayzinq» (owner, 2026-12-28): the company turns it on for all of its agents, each in his own pharmacies.
  { id: "merchCheck", group: "visits", kind: "always" },
  { id: "orderTake", group: "visits", kind: "perAgent", cardFlag: "canTakeOrders" },
  { id: "presentations", group: "visits", kind: "always" },
  { id: "brandPotential", group: "visits", kind: "always" },
  { id: "doctorAssessment", group: "visits", kind: "never" },
  { id: "photoReview", group: "visits", kind: "never" },

  // --- Clients and organizations
  { id: "clientsViewOwn", group: "clients", kind: "always" },
  { id: "clientsViewOthers", group: "clients", kind: "never" },
  {
    id: "contactCreateRequest", group: "clients", kind: "switch", setting: "agentContactCreateRequests",
    surfaces: ["app"],
  },
  {
    id: "contactChangeRequest", group: "clients", kind: "switch", setting: "agentContactChangeRequests",
    surfaces: ["app", "web"],
  },
  {
    id: "customerCreateRequest", group: "clients", kind: "switch", setting: "agentCustomerCreateRequests",
    surfaces: ["web"],
  },
  // «Клиент здесь» (owner, 2026-10-12): from the spot, with the place the
  // phone is at — src/lib/mtm/customer-location-request.ts.
  {
    id: "customerLocationRequest", group: "clients", kind: "switch", setting: "agentCustomerLocationRequests",
    surfaces: ["app"],
  },
  // «Часы не те?» (owner, 2026-11-02): the real «часы приёма» from the spot,
  // a manager accepts them — src/lib/mtm/customer-hours-request.ts.
  { id: "customerHoursRequest", group: "clients", kind: "always" },
  { id: "masterDataEdit", group: "clients", kind: "never" },
  { id: "clientTransfer", group: "clients", kind: "never" },

  // --- Tasks
  { id: "taskExecute", group: "tasks", kind: "always" },
  { id: "taskSelfCreate", group: "tasks", kind: "switch", setting: "taskSelfCreate", surfaces: ["app", "web"] },
  {
    id: "taskSelfRecurring", group: "tasks", kind: "switch", setting: "taskSelfRecurring",
    surfaces: ["app", "web"], requires: "taskSelfCreate",
  },
  { id: "taskManageOthers", group: "tasks", kind: "never" },

  // --- Team, results, approvals
  { id: "kpiOwn", group: "team", kind: "always" },
  { id: "kpiTeam", group: "team", kind: "never" },
  { id: "messagesRead", group: "team", kind: "always" },
  { id: "messagesWrite", group: "team", kind: "never" },
  { id: "requestsDecide", group: "team", kind: "never" },
] as const satisfies readonly AgentPermissionRow[]

export type AgentPermissionId = typeof AGENT_PERMISSION_ROWS[number]["id"]
export type AgentSwitchRow = Extract<typeof AGENT_PERMISSION_ROWS[number], { kind: "switch" }>
export type AgentSwitchId = AgentSwitchRow["id"]

export const AGENT_SWITCH_ROWS: readonly AgentSwitchRow[] = AGENT_PERMISSION_ROWS.filter(
  (row): row is AgentSwitchRow => row.kind === "switch",
)

/** The 403 an agent gets for a function the organization switched off. */
export const MTM_AGENT_PERMISSION_DISABLED = "MTM_AGENT_PERMISSION_DISABLED"

function switchRow(id: AgentSwitchId): AgentSwitchRow {
  const row = AGENT_SWITCH_ROWS.find((candidate) => candidate.id === id)
  if (!row) throw new Error(`Unknown agent permission: ${id}`)
  return row
}

/**
 * Whether the organization lets its agents use this function. A switch that
 * depends on another is off while the other is — "recurring own tasks" means
 * nothing once "own tasks" is off, and the API refuses both.
 */
export function agentPermissionEnabled(settings: Partial<AgentPermissionSettings>, id: AgentSwitchId): boolean {
  const row = switchRow(id)
  if (settings[row.setting] !== true) return false
  return !("requires" in row) || settings[row.requires] === true
}

/** Every switch at once — what the field app receives in its bootstrap. */
export type AgentPermissionStates = Record<AgentSwitchId, boolean>
export function agentPermissionStates(settings: Partial<AgentPermissionSettings>): AgentPermissionStates {
  return Object.fromEntries(
    AGENT_SWITCH_ROWS.map((row) => [row.id, agentPermissionEnabled(settings, row.id)]),
  ) as AgentPermissionStates
}

/** The body of the refusal; the route adds the 403. */
export function agentPermissionDeniedBody(id: AgentSwitchId) {
  return {
    error: "The organization has switched this function off for field agents",
    code: MTM_AGENT_PERMISSION_DISABLED,
    permission: id,
  }
}

/** Active agent cards that hold a per-agent grant: "3 of 5 agents". */
export function agentCardFlagCount(
  cards: readonly (AgentCardGrants & { role: string; status: string })[],
  flag: AgentCardFlag,
): { granted: number; total: number } {
  const agents = cards.filter((card) => card.role === "AGENT" && card.status === "ACTIVE")
  const granted = agents.filter((card) => agentCardGrants(card, flag)).length
  return { granted, total: agents.length }
}
